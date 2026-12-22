-- One-day substitute access, sub plans, and the notes subs leave.
--
-- A teacher makes a pass for one sub and one date. The pass is a private link holding a
-- random token; only its hash is stored. The link works from midnight to midnight on that
-- date in the teacher's time zone, and the teacher can turn it off sooner.
-- Subs have no account and no table access. They reach data only through sub_view(), which
-- returns the shared classes and nothing else, and can write only their own note with
-- sub_save_note(). PINs, class codes, billing and account details are never included.
-- Passes stay after they end, so the sub's notes are kept for the school year.

-- The teacher's standing sub plan. Live: a sub sees the latest saved version.
create table public.sub_plans (
  teacher_id uuid primary key references public.teachers (id) on delete cascade,
  -- { "start", "routines", "contacts", "emergency" }
  general jsonb not null default '{}' check (jsonb_typeof(general) = 'object' and pg_column_size(general) <= 40000),
  -- { "<class id>": { "plan", "early", "helpers" } }
  classes jsonb not null default '{}' check (jsonb_typeof(classes) = 'object' and pg_column_size(classes) <= 200000),
  updated_at timestamptz not null default now()
);
create trigger sub_plans_updated before update on public.sub_plans
  for each row execute function public.touch_updated_at();

create table public.sub_passes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  sub_name text not null check (char_length(sub_name) between 1 and 80),
  day date not null,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  class_ids uuid[] not null check (cardinality(class_ids) between 1 and 40),
  show_grades boolean not null default false,
  show_points boolean not null default false,
  show_links boolean not null default true,
  message text not null default '' check (char_length(message) <= 4000),
  token_hash text not null unique,
  revoked_at timestamptz,
  opened_at timestamptz,
  -- [{ "class_id": uuid | null, "class_name": text, "text": text }]; the name is kept in case the class is deleted
  notes jsonb not null default '[]' check (jsonb_typeof(notes) = 'array'),
  notes_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > starts_at and expires_at <= starts_at + interval '26 hours')
);
create index sub_passes_teacher_idx on public.sub_passes (teacher_id, day desc);

alter table public.sub_plans enable row level security;
create policy sub_plans_select on public.sub_plans for select to authenticated
  using (teacher_id = (select auth.uid()));
create policy sub_plans_insert on public.sub_plans for insert to authenticated
  with check (teacher_id = (select auth.uid()) and (select public.teacher_can_write()));
create policy sub_plans_update on public.sub_plans for update to authenticated
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()) and (select public.teacher_can_write()));
revoke all on public.sub_plans from anon;

-- Teachers read their passes, turn them off and delete them. Turning one off always works,
-- even after a trial ends. Everything else goes through the functions below.
alter table public.sub_passes enable row level security;
create policy sub_passes_select on public.sub_passes for select to authenticated
  using (teacher_id = (select auth.uid()));
create policy sub_passes_delete on public.sub_passes for delete to authenticated
  using (teacher_id = (select auth.uid()));
revoke all on public.sub_passes from anon, authenticated;
grant select (id, teacher_id, sub_name, day, starts_at, expires_at, class_ids, show_grades, show_points,
              show_links, message, revoked_at, opened_at, notes, notes_at, created_at)
  on public.sub_passes to authenticated;
grant delete on public.sub_passes to authenticated;

-- p: { name, day, tz, classes: [uuid], grades, points, links, message } -> { id, token }
-- The token is returned once and can't be read again.
create or replace function public.create_sub_pass(p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_tz text := coalesce(p ->> 'tz', '');
  v_day date := (p ->> 'day')::date;
  v_today date;
  v_classes uuid[];
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
  v_id uuid;
begin
  if v_uid is null or not public.teacher_can_write(v_uid) then
    raise exception 'Your trial has ended' using errcode = '42501';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_tz) then
    select timezone into v_tz from public.teachers where id = v_uid;
  end if;
  v_today := (now() at time zone v_tz)::date;
  if v_day is null or v_day < v_today or v_day > v_today + 180 then
    raise exception 'Pick today or a day in the next six months.' using errcode = '22023';
  end if;
  select array_agg(c.id order by c.sort_order) into v_classes from public.classes c
  where c.teacher_id = v_uid and c.archived_at is null
    and c.id in (select x::uuid from jsonb_array_elements_text(coalesce(p -> 'classes', '[]')) x);
  if v_classes is null then
    raise exception 'Pick at least one class to share.' using errcode = '22023';
  end if;
  insert into public.sub_passes (teacher_id, sub_name, day, starts_at, expires_at, class_ids,
                                 show_grades, show_points, show_links, message, token_hash)
  values (v_uid, trim(coalesce(p ->> 'name', '')), v_day,
          v_day::timestamp at time zone v_tz, (v_day + 1)::timestamp at time zone v_tz, v_classes,
          coalesce((p ->> 'grades')::boolean, false), coalesce((p ->> 'points')::boolean, false),
          coalesce((p ->> 'links')::boolean, true), trim(coalesce(p ->> 'message', '')),
          encode(extensions.digest(v_token, 'sha256'), 'hex'))
  returning id into v_id;
  insert into public.audit_log (action, teacher_id, details)
  values ('sub_pass_created', v_uid, jsonb_build_object('pass', v_id, 'day', v_day, 'classes', cardinality(v_classes)));
  return jsonb_build_object('id', v_id, 'token', v_token);
end;
$$;

-- A new link for the same pass, for when the first one was lost. The old link stops working.
create or replace function public.renew_sub_pass(p_id uuid)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if not public.teacher_can_write(auth.uid()) then
    raise exception 'Your trial has ended' using errcode = '42501';
  end if;
  update public.sub_passes
  set token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex'), revoked_at = null
  where id = p_id and teacher_id = auth.uid() and expires_at > now();
  if not found then
    raise exception 'That sub link has already ended.' using errcode = '22023';
  end if;
  insert into public.audit_log (action, teacher_id, details)
  values ('sub_pass_renewed', auth.uid(), jsonb_build_object('pass', p_id));
  return v_token;
end;
$$;

create or replace function public.revoke_sub_pass(p_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.sub_passes set revoked_at = now()
  where id = p_id and teacher_id = auth.uid() and revoked_at is null;
  if found then
    insert into public.audit_log (action, teacher_id, details)
    values ('sub_pass_revoked', auth.uid(), jsonb_build_object('pass', p_id));
  end if;
end;
$$;

-- What a sub sees for one pass. Internal: callers check access first.
create or replace function public.sub_payload(p_pass uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ok', true,
    'sub_name', p.sub_name, 'day', p.day, 'expires_at', p.expires_at, 'message', p.message,
    'show_grades', p.show_grades, 'show_points', p.show_points,
    'teacher', jsonb_build_object(
      'name', coalesce(nullif(trim(t.title || ' ' || t.last_name), ''), nullif(t.call_me, ''), t.first_name),
      'school', t.school_name),
    'general', coalesce(sp.general, '{}'),
    'notes', p.notes, 'notes_at', p.notes_at,
    -- The day's bell schedule: one set for this date, then for this weekday, then the regular one.
    'schedule', (
      select jsonb_build_object('name', b.name, 'blocks', b.blocks) from public.bell_schedules b
      where b.teacher_id = p.teacher_id
        and (b.is_main or p.day = any (b.dates) or extract(dow from p.day)::smallint = any (b.weekdays))
      order by (p.day = any (b.dates)) desc, b.is_main, b.sort_order limit 1),
    'links', case when p.show_links then coalesce((
      select jsonb_agg(jsonb_build_object('title', l.title, 'url', l.url, 'category', l.category) order by l.sort_order)
      from public.teacher_links l where l.teacher_id = p.teacher_id), '[]') else '[]' end,
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'course', c.course, 'start', c.start_time, 'end', c.end_time,
        'plan', coalesce(sp.classes -> c.id::text, '{}'),
        'seating', (select jsonb_build_object('layout', sc.layout, 'seats', sc.seats)
                    from public.seating_charts sc where sc.class_id = c.id),
        'assignments', coalesce((
          select jsonb_agg(jsonb_build_object('title', a.title, 'description', a.description, 'due_at', a.due_at)
                           order by a.due_at nulls last)
          from public.assignments a
          where a.class_id = c.id and a.published and (a.due_at is null or a.due_at >= p.starts_at)), '[]'),
        'students', coalesce((
          select jsonb_agg(jsonb_build_object('id', s.id, 'first', s.first_name, 'last', s.last_name, 'color', s.avatar_color)
            || case when p.show_points then jsonb_build_object('points', coalesce((
                 select sum(e.points) from public.behavior_events e where e.student_id = s.id and e.class_id = c.id), 0))
               else '{}' end
            || case when p.show_grades then jsonb_build_object(
                 -- Same math as the gradebook: category averages, weighted when the class uses weights.
                 'average', (
                   select round(100 * case when bool_or(g.w > 0) then sum(g.r * g.w) / nullif(sum(g.w), 0) else avg(g.r) end, 1)
                   from (select coalesce(max(gc.weight), 0) w, sum(sb.score) / sum(a.points_possible) r
                         from public.submissions sb join public.assignments a on a.id = sb.assignment_id
                         left join public.grade_categories gc on gc.id = a.category_id
                         where a.class_id = c.id and sb.student_id = s.id and sb.status = 'graded' and sb.score is not null
                         group by a.category_id) g),
                 'missing', coalesce((
                   select jsonb_agg(a.title order by a.due_at nulls last)
                   from public.submissions sb join public.assignments a on a.id = sb.assignment_id
                   where a.class_id = c.id and sb.student_id = s.id and sb.status = 'missing'), '[]'))
               else '{}' end
            order by s.first_name, s.last_name)
          from public.enrollments en join public.students s on s.id = en.student_id
          where en.class_id = c.id and en.status = 'active'), '[]'))
        order by c.sort_order)
      from public.classes c
      where c.id = any (p.class_ids) and c.teacher_id = p.teacher_id and c.archived_at is null), '[]'))
  from public.sub_passes p
  join public.teachers t on t.id = p.teacher_id
  left join public.sub_plans sp on sp.teacher_id = p.teacher_id
  where p.id = p_pass;
$$;

-- The pass behind a token, with why it can't be used, if it can't. Internal.
create or replace function public.sub_pass_check(p_token text, out pass_id uuid, out problem jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare
  p public.sub_passes;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{64}$' then
    problem := jsonb_build_object('ok', false, 'error', 'invalid');
    return;
  end if;
  select * into p from public.sub_passes where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  if not found then
    problem := jsonb_build_object('ok', false, 'error', 'invalid');
  elsif p.revoked_at is not null or not public.teacher_can_write(p.teacher_id) then
    problem := jsonb_build_object('ok', false, 'error', 'off');
  elsif now() < p.starts_at then
    problem := jsonb_build_object('ok', false, 'error', 'early', 'day', p.day);
  elsif now() >= p.expires_at then
    problem := jsonb_build_object('ok', false, 'error', 'ended', 'day', p.day);
  else
    pass_id := p.id;
  end if;
end;
$$;

create or replace function public.sub_view(p_token text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v record;
begin
  select * into v from public.sub_pass_check(p_token);
  if v.pass_id is null then
    return v.problem;
  end if;
  update public.sub_passes set opened_at = now() where id = v.pass_id and opened_at is null;
  return public.sub_payload(v.pass_id);
end;
$$;

-- The teacher's own look at a pass, on any day.
create or replace function public.sub_preview(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.sub_payload(p.id) from public.sub_passes p where p.id = p_id and p.teacher_id = auth.uid();
$$;

-- p_notes: [{ class_id: uuid | null, text }], one per class plus one (null) for the whole day.
create or replace function public.sub_save_note(p_token text, p_notes jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v record;
  v_notes jsonb;
begin
  select * into v from public.sub_pass_check(p_token);
  if v.pass_id is null then
    return v.problem;
  end if;
  if jsonb_typeof(p_notes) is distinct from 'array' or jsonb_array_length(p_notes) > 41
     or exists (select 1 from jsonb_array_elements(p_notes) n where char_length(n ->> 'text') > 5000) then
    return jsonb_build_object('ok', false, 'error', 'too_long');
  end if;
  -- Class names come from the database, and only classes on this pass are kept.
  select coalesce(jsonb_agg(jsonb_build_object('class_id', c.id, 'class_name', coalesce(c.name, ''), 'text', trim(n.v ->> 'text'))
                            order by n.ord), '[]')
  into v_notes
  from jsonb_array_elements(p_notes) with ordinality n(v, ord)
  join public.sub_passes p on p.id = v.pass_id
  left join public.classes c on c.id::text = n.v ->> 'class_id' and c.id = any (p.class_ids) and c.teacher_id = p.teacher_id
  where trim(coalesce(n.v ->> 'text', '')) <> '' and (n.v ->> 'class_id' is null or c.id is not null);
  update public.sub_passes set notes = v_notes, notes_at = now() where id = v.pass_id;
  return jsonb_build_object('ok', true, 'notes_at', now());
end;
$$;

revoke execute on function public.create_sub_pass(jsonb), public.renew_sub_pass(uuid), public.revoke_sub_pass(uuid),
  public.sub_payload(uuid), public.sub_pass_check(text), public.sub_view(text), public.sub_preview(uuid),
  public.sub_save_note(text, jsonb) from public, anon, authenticated;
grant execute on function public.create_sub_pass(jsonb), public.renew_sub_pass(uuid), public.revoke_sub_pass(uuid),
  public.sub_preview(uuid) to authenticated;
grant execute on function public.sub_view(text), public.sub_save_note(text, jsonb) to anon, authenticated;
