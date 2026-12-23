-- Hall passes: a student asks to leave, the teacher approves, the student signs back in.
--
-- requested -> out -> returned        the normal trip; left_at and returned_at give the time away
-- requested -> denied | cancelled     the teacher said no, or the student changed their mind
-- requested -> expired                nobody answered within an hour
-- out       -> no_return              still out 12 hours later, so there is no time to record
--
-- Times always come from the database clock. Students pick a destination from a fixed list and
-- can't type a reason, so no health details are collected. Every change goes through the
-- functions below; teachers can read their own rows and nobody can edit them directly.

create table public.hall_passes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  class_id uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  destination text not null check (destination in ('Bathroom', 'Water', 'Nurse', 'Office', 'Library', 'Locker', 'Other')),
  status text not null default 'requested'
    check (status in ('requested', 'out', 'returned', 'denied', 'cancelled', 'expired', 'no_return')),
  requested_at timestamptz not null default now(),
  left_at timestamptz,
  returned_at timestamptz,
  returned_by text check (returned_by in ('student', 'teacher')),
  check (status not in ('out', 'returned', 'no_return') or left_at is not null),
  check ((status = 'returned') = (returned_at is not null)),
  check (returned_at is null or returned_at >= left_at)
);
create index hall_passes_teacher_idx on public.hall_passes (teacher_id, requested_at desc);
create index hall_passes_student_idx on public.hall_passes (student_id, requested_at desc);
create index hall_passes_class_idx on public.hall_passes (class_id);
-- One open pass per student.
create unique index hall_passes_open_idx on public.hall_passes (student_id) where status in ('requested', 'out');

alter table public.hall_passes enable row level security;
create policy hall_passes_select on public.hall_passes for select to authenticated
  using (teacher_id = (select auth.uid()));
revoke all on public.hall_passes from anon, authenticated;
grant select on public.hall_passes to authenticated;

-- Close passes that were never answered or never signed back in. Internal.
create or replace function public.hall_pass_tidy(p_teacher uuid)
returns void language sql volatile security definer set search_path = '' as $$
  update public.hall_passes
  set status = case status when 'requested' then 'expired' else 'no_return' end
  where teacher_id = p_teacher
    and ((status = 'requested' and requested_at < now() - interval '1 hour')
      or (status = 'out' and left_at < now() - interval '12 hours'));
$$;

-- ---------------------------------------------------------------- students

-- The class this student signed in to. Internal.
create or replace function public.student_session_class()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.class_id from public.student_sessions s
  where s.student_id = public.current_student_id()
    and s.token_hash = encode(extensions.digest(
      current_setting('request.headers', true)::json ->> 'x-student-token', 'sha256'), 'hex');
$$;

-- { on, now, pass }: whether the teacher uses hall passes, the database clock, and the
-- student's latest pass from the last 12 hours. Null when signed out.
create or replace function public.student_hall_pass()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid := public.current_student_id();
  v_teacher uuid;
begin
  if v_sid is null then
    return null;
  end if;
  select teacher_id into v_teacher from public.students where id = v_sid;
  perform public.hall_pass_tidy(v_teacher);
  return jsonb_build_object(
    'on', not exists (select 1 from public.hub_settings h where h.teacher_id = v_teacher and 'hallpass' = any (h.hidden_tabs)),
    'now', now(),
    'pass', (
      select jsonb_build_object('id', p.id, 'destination', p.destination, 'status', p.status, 'requested_at', p.requested_at,
                                'left_at', p.left_at, 'returned_at', p.returned_at)
      from public.hall_passes p
      where p.student_id = v_sid and (p.requested_at > now() - interval '12 hours' or p.status = 'out')
      order by p.requested_at desc limit 1));
end;
$$;

create or replace function public.student_hall_request(p_destination text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid := public.current_student_id();
  v_class uuid := public.student_session_class();
  v_state jsonb;
begin
  if v_sid is null or v_class is null or not public.student_in_class(v_class) then
    return null;
  end if;
  v_state := public.student_hall_pass();   -- also closes stale passes
  if not (v_state ->> 'on')::boolean then
    raise exception 'Your teacher isn''t using hall passes here. Ask them in person.' using errcode = '22023';
  end if;
  if (select count(*) from public.hall_passes where student_id = v_sid and requested_at > now() - interval '12 hours') >= 20 then
    raise exception 'That''s a lot of requests for one day. Ask your teacher in person.' using errcode = '22023';
  end if;
  -- A second tap, or a second device, keeps the pass that is already open.
  insert into public.hall_passes (teacher_id, class_id, student_id, destination)
  select c.teacher_id, c.id, v_sid, p_destination from public.classes c where c.id = v_class
  on conflict (student_id) where status in ('requested', 'out') do nothing;
  return public.student_hall_pass();
end;
$$;

create or replace function public.student_hall_cancel()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.hall_passes set status = 'cancelled'
  where student_id = public.current_student_id() and status = 'requested';
  return public.student_hall_pass();
end;
$$;

-- "I'm back"
create or replace function public.student_hall_return()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.hall_passes set status = 'returned', returned_at = now(), returned_by = 'student'
  where student_id = public.current_student_id() and status = 'out' and left_at >= now() - interval '12 hours';
  return public.student_hall_pass();
end;
$$;

-- ---------------------------------------------------------------- teachers

-- Requests waiting and students out right now, for the signed-in teacher.
create or replace function public.hall_pass_open()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    return null;
  end if;
  perform public.hall_pass_tidy(auth.uid());
  return jsonb_build_object('now', now(), 'passes', coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'class_id', p.class_id, 'student_id', p.student_id,
             'first_name', s.first_name, 'last_name', s.last_name, 'avatar_color', s.avatar_color, 'class_name', c.name,
             'destination', p.destination, 'status', p.status, 'requested_at', p.requested_at, 'left_at', p.left_at)
           order by p.requested_at)
    from public.hall_passes p
    join public.students s on s.id = p.student_id
    join public.classes c on c.id = p.class_id
    where p.teacher_id = auth.uid() and p.status in ('requested', 'out')), '[]'));
end;
$$;

-- p_action: 'approve' (the time away starts now), 'deny', or 'back' for a student who forgot to sign in.
create or replace function public.hall_pass_decide(p_id uuid, p_action text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_action in ('approve', 'deny') then
    if not public.teacher_can_write(auth.uid()) then
      raise exception 'Your trial has ended' using errcode = '42501';
    end if;
    perform public.hall_pass_tidy(auth.uid());
    update public.hall_passes
    set status = case p_action when 'approve' then 'out' else 'denied' end,
        left_at = case p_action when 'approve' then now() end
    where id = p_id and teacher_id = auth.uid() and status = 'requested';
  elsif p_action = 'back' then
    update public.hall_passes set status = 'returned', returned_at = now(), returned_by = 'teacher'
    where id = p_id and teacher_id = auth.uid() and status = 'out';
  else
    raise exception 'Unknown action' using errcode = '22023';
  end if;
  if not found then
    raise exception 'That pass has already changed. The list is up to date now.' using errcode = '22023';
  end if;
end;
$$;

revoke execute on function public.hall_pass_tidy(uuid), public.student_session_class(), public.student_hall_pass(),
  public.student_hall_request(text), public.student_hall_cancel(), public.student_hall_return(),
  public.hall_pass_open(), public.hall_pass_decide(uuid, text) from public, anon, authenticated;
grant execute on function public.student_hall_pass(), public.student_hall_request(text),
  public.student_hall_cancel(), public.student_hall_return() to anon, authenticated;
grant execute on function public.hall_pass_open(), public.hall_pass_decide(uuid, text) to authenticated;
