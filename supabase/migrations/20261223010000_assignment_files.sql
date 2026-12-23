-- Assignment files: a teacher attaches a file, and each student gets their own Google copy to edit
-- (or everyone opens the same view-only file). Students can turn work in and take it back.
--
-- The files live in the teacher's own Google Drive (see src/google.js, POST /api/google/copies).
-- Students have no Google account here, so a copy opens for anyone who has its link. A student is
-- only ever given the link to their own copy, through student_work().

alter table public.assignments add column file jsonb;
-- { id, name, url, mode: 'copy' | 'view' }
alter table public.assignments add constraint assignments_file_ok check (
  file is null or (
    jsonb_typeof(file) = 'object' and pg_column_size(file) <= 2000
    and coalesce(file ->> 'mode', '') in ('copy', 'view')
    and coalesce(file ->> 'id', '') ~ '^[A-Za-z0-9_-]{10,200}$'
    and coalesce(file ->> 'url', '') ~ '^https://(docs|drive)\.google\.com/'));

create table public.assignment_copies (
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  file_id text not null check (file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  url text not null check (url ~ '^https://(docs|drive)\.google\.com/' and length(url) <= 500),
  created_at timestamptz not null default now(),
  primary key (assignment_id, student_id)
);
create index assignment_copies_student_idx on public.assignment_copies (student_id);

alter table public.assignment_copies enable row level security;
create policy assignment_copies_select on public.assignment_copies for select to authenticated
  using (public.owns_assignment(assignment_id));
create policy assignment_copies_insert on public.assignment_copies for insert to authenticated
  with check (public.owns_assignment(assignment_id) and public.owns_student(student_id) and (select public.teacher_can_write()));
revoke all on public.assignment_copies from anon;
revoke update, delete, truncate on public.assignment_copies from authenticated;

-- What student_me() leaves out of each assignment: the directions, the student's own file and what
-- they wrote. Null when signed out.
create or replace function public.student_work()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := public.current_student_id();
  v_class uuid;
begin
  if v_sid is null then
    return null;
  end if;
  v_class := public.student_session_class();
  return coalesce((
    select jsonb_object_agg(a.id, jsonb_build_object(
      'directions', a.description,
      'body', coalesce(sub.body, ''),
      'file', case when a.file is not null then jsonb_build_object(
        'name', a.file ->> 'name', 'mode', a.file ->> 'mode',
        -- null while this student's copy is still being made
        'url', case a.file ->> 'mode' when 'copy' then c.url else a.file ->> 'url' end) end))
    from public.assignments a
    left join public.assignment_copies c on c.assignment_id = a.id and c.student_id = v_sid
    left join public.submissions sub on sub.assignment_id = a.id and sub.student_id = v_sid
    where a.class_id = v_class and a.published), '{}');
end;
$$;

-- Turn work in. Returns the new status. Graded and excused work stays as the teacher left it.
create or replace function public.student_turn_in(p_assignment uuid, p_body text default '')
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid := public.current_student_id();
  v_status text;
begin
  if v_sid is null then
    return null;
  end if;
  if length(p_body) > 10000 then
    raise exception 'That answer is too long. Shorten it and try again.' using errcode = '22023';
  end if;
  insert into public.submissions as s (assignment_id, student_id, status, body, submitted_at)
  select a.id, v_sid, case when a.due_at < now() then 'late' else 'submitted' end, coalesce(p_body, ''), now()
  from public.assignments a
  where a.id = p_assignment and a.published and a.class_id = public.student_session_class() and public.student_in_class(a.class_id)
  on conflict (assignment_id, student_id) do update
    set status = excluded.status, body = excluded.body, submitted_at = excluded.submitted_at
    where s.status not in ('graded', 'excused')
  returning s.status into v_status;
  if v_status is null then
    raise exception 'This assignment is already graded or was taken down.' using errcode = '22023';
  end if;
  return v_status;
end;
$$;

-- Take work back to keep editing. Only before it is graded.
create or replace function public.student_take_back(p_assignment uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from public.submissions
  where assignment_id = p_assignment and student_id = public.current_student_id()
    and status in ('submitted', 'late') and submitted_at is not null and graded_at is null;
  return found;
end;
$$;

revoke execute on function public.student_work(), public.student_turn_in(uuid, text), public.student_take_back(uuid)
  from public, anon, authenticated;
grant execute on function public.student_work(), public.student_turn_in(uuid, text), public.student_take_back(uuid)
  to anon, authenticated;
