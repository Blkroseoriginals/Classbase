-- ClassBase accounts: teachers, classes, students, grades, points, student PIN sign-in.
--
-- Run this once in the Supabase SQL editor (or `supabase db push`).
-- Every table has row-level security on. The rules:
--   * A teacher reads and writes only their own rows (teacher_id = auth.uid()).
--   * A teacher whose free trial ended (and who has not paid) can still read, but not write.
--   * The owner (teachers.role = 'owner') can read and write everything, for /admin.
--   * A student signs in with class code + first name + 4-digit PIN through
--     student_sign_in(). That returns a session token the page sends as the
--     x-student-token header. Students can read only their own work, points and classes.
--   * Billing and role columns can only be changed by the owner or the server.
--
-- Student data is kept minimal on purpose: no email, birthday or photo.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.teachers (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  first_name text not null default '',
  last_name text not null default '',
  title text not null default '',              -- Mr., Ms., Dr. ...
  call_me text not null default '',            -- what students call them
  photo_url text,                              -- small data: URL or storage path
  avatar_color text not null default '#FFC83D',
  school_name text not null default '',
  district text not null default '',
  grade_levels text[] not null default '{}',
  subjects text[] not null default '{}',
  timezone text not null default 'America/Los_Angeles',
  onboarding_step int not null default 0,
  onboarded_at timestamptz,
  -- owner / billing (protected: see protect_teacher_columns)
  role text not null default 'teacher' check (role in ('teacher', 'owner')),
  status text not null default 'trial'
    check (status in ('trial', 'active', 'past_due', 'paused', 'canceled', 'comped')),
  plan text not null default 'teacher' check (plan in ('teacher', 'school')),
  school_id uuid,                              -- schools table arrives with the admin console
  trial_ends_at timestamptz not null default (now() + interval '30 days'),
  paid_since timestamptz,
  canceled_at timestamptz,
  cancel_at_period_end boolean not null default false,
  comp_reason text,
  last_active_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Private owner notes live apart from teachers so a teacher can never read them.
create table public.teacher_admin_notes (
  teacher_id uuid primary key references public.teachers (id) on delete cascade,
  tags text[] not null default '{}',
  owner_notes text not null default '',
  updated_at timestamptz not null default now()
);

-- One per teacher. Same shape the setup wizard and the admin console's "Hub setup" write.
create table public.hub_settings (
  teacher_id uuid primary key references public.teachers (id) on delete cascade,
  hidden_tabs text[] not null default '{}',
  tab_names jsonb not null default '{}',
  grading_scale text not null default 'letter' check (grading_scale in ('letter', 'points', 'standards')),
  points_on boolean not null default true,
  ranks_on boolean not null default true,
  feed_approval boolean not null default true,
  parent_reports boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'teacher' check (updated_by in ('teacher', 'owner'))
);

create table public.rank_levels (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  level int not null,
  title text not null,
  threshold int not null default 0,
  unique (teacher_id, level)
);

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  name text not null,
  course text not null default '',
  subject text not null default '',
  start_time time,
  end_time time,
  join_code text not null unique check (join_code ~ '^[A-Z0-9]{4,10}$'),
  sort_order int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index classes_teacher_idx on public.classes (teacher_id);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  first_name text not null check (length(first_name) between 1 and 60),
  last_name text not null default '' check (length(last_name) <= 60),
  avatar_color text not null default '#FFC83D',
  pin_hash text,                                -- bcrypt; never readable through the API
  pin_set_at timestamptz,
  failed_pin_attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
create index students_teacher_idx on public.students (teacher_id);

create table public.enrollments (
  class_id uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  status text not null default 'active' check (status in ('pending', 'active', 'removed')),
  seat_index int,
  joined_at timestamptz not null default now(),
  primary key (class_id, student_id)
);
create index enrollments_student_idx on public.enrollments (student_id);

create table public.grade_categories (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  name text not null,
  weight numeric not null default 0 check (weight >= 0 and weight <= 100),
  sort_order int not null default 0
);
create index grade_categories_class_idx on public.grade_categories (class_id);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  category_id uuid references public.grade_categories (id) on delete set null,
  title text not null,
  description text not null default '',
  points_possible numeric not null default 10 check (points_possible > 0),
  due_at timestamptz,
  kind text not null default 'classwork' check (kind in ('classwork', 'project', 'quiz', 'warmup', 'game', 'cfa')),
  published boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index assignments_class_idx on public.assignments (class_id);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  status text not null default 'missing' check (status in ('missing', 'submitted', 'late', 'graded', 'excused')),
  score numeric check (score >= 0),
  feedback text not null default '',
  body text not null default '',
  submitted_at timestamptz,
  graded_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (assignment_id, student_id)
);
create index submissions_student_idx on public.submissions (student_id);

create table public.behavior_skills (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  name text not null,
  points int not null check (points <> 0 and points between -100 and 100),
  icon text not null default '',
  sort_order int not null default 0
);
create index behavior_skills_teacher_idx on public.behavior_skills (teacher_id);

create table public.behavior_events (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  skill_id uuid references public.behavior_skills (id) on delete set null,
  label text not null default '',
  points int not null,
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index behavior_events_student_idx on public.behavior_events (student_id);
create index behavior_events_class_idx on public.behavior_events (class_id, created_at);

-- Student sessions. Only a SHA-256 of the token is stored.
create table public.student_sessions (
  token_hash text primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  class_id uuid not null references public.classes (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index student_sessions_student_idx on public.student_sessions (student_id);

-- Failed student sign-ins per class code, to slow down guessing.
create table public.student_sign_in_failures (
  id bigint generated always as identity primary key,
  join_code text not null,
  at timestamptz not null default now()
);
create index student_sign_in_failures_idx on public.student_sign_in_failures (join_code, at);

-- Append-only log of owner actions and sensitive teacher actions.
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid default auth.uid(),
  action text not null,
  teacher_id uuid,
  details jsonb not null default '{}',
  at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Helper functions used by the policies
-- ---------------------------------------------------------------------------

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.teachers t where t.id = auth.uid() and t.role = 'owner');
$$;

-- Trial or paid accounts can write. A trial that ran out, or a paused or
-- canceled account, can only read until it pays.
create or replace function public.teacher_can_write(p_teacher uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.teachers t
    where t.id = p_teacher
      and (t.role = 'owner'
           or t.status in ('active', 'comped', 'past_due')
           or (t.status = 'trial' and t.trial_ends_at > now()))
  );
$$;

create or replace function public.owns_class(p_class uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.classes c where c.id = p_class and c.teacher_id = auth.uid());
$$;

create or replace function public.owns_student(p_student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.students s where s.id = p_student and s.teacher_id = auth.uid());
$$;

create or replace function public.owns_assignment(p_assignment uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a join public.classes c on c.id = a.class_id
    where a.id = p_assignment and c.teacher_id = auth.uid()
  );
$$;

-- The student behind this request, from the x-student-token header, or null.
create or replace function public.current_student_id()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_token text;
  v_id uuid;
begin
  begin
    v_token := current_setting('request.headers', true)::json ->> 'x-student-token';
  exception when others then
    return null;
  end;
  if v_token is null or length(v_token) < 32 then
    return null;
  end if;
  select s.student_id into v_id
  from public.student_sessions s
  join public.classes c on c.id = s.class_id
  where s.token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex')
    and s.expires_at > now()
    and c.archived_at is null
    and public.teacher_can_write(c.teacher_id);   -- student sign-in is off while the teacher is paused
  return v_id;
end;
$$;

create or replace function public.student_in_class(p_class uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.enrollments e
    where e.class_id = p_class and e.student_id = public.current_student_id() and e.status = 'active'
  );
$$;

create or replace function public.new_join_code()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  v_alpha constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
begin
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alpha, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % length(v_alpha)), 1);
    end loop;
    exit when not exists (select 1 from public.classes where join_code = v_code);
  end loop;
  return v_code;
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger teachers_updated before update on public.teachers
  for each row execute function public.touch_updated_at();
create trigger hub_settings_updated before update on public.hub_settings
  for each row execute function public.touch_updated_at();
create trigger submissions_updated before update on public.submissions
  for each row execute function public.touch_updated_at();

-- Teachers can edit their profile, but not their role, plan or billing state.
create or replace function public.protect_teacher_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') or public.is_owner() then
    return new;
  end if;
  if new.role is distinct from old.role
     or new.status is distinct from old.status
     or new.plan is distinct from old.plan
     or new.school_id is distinct from old.school_id
     or new.trial_ends_at is distinct from old.trial_ends_at
     or new.paid_since is distinct from old.paid_since
     or new.canceled_at is distinct from old.canceled_at
     or new.cancel_at_period_end is distinct from old.cancel_at_period_end
     or new.comp_reason is distinct from old.comp_reason
     or new.id is distinct from old.id
     or new.created_at is distinct from old.created_at then
    raise exception 'Only ClassBase can change plan or billing fields' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger teachers_protect before update on public.teachers
  for each row execute function public.protect_teacher_columns();

-- New sign-up (email or Google) -> teacher row on a 30-day trial, with default
-- settings, rank ladder and praise / demerit buttons.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_first text := coalesce(nullif(m ->> 'first_name', ''), nullif(m ->> 'given_name', ''),
                           split_part(coalesce(m ->> 'full_name', m ->> 'name', ''), ' ', 1), '');
  v_last text := coalesce(nullif(m ->> 'last_name', ''), nullif(m ->> 'family_name', ''),
                          nullif(regexp_replace(coalesce(m ->> 'full_name', m ->> 'name', ''), '^\S+\s*', ''), ''), '');
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;
  insert into public.teachers (id, email, first_name, last_name, grade_levels)
  values (new.id, new.email, left(v_first, 60), left(v_last, 60),
          case when m ? 'grade_band' then array[m ->> 'grade_band'] else '{}' end)
  on conflict (id) do nothing;
  insert into public.hub_settings (teacher_id) values (new.id) on conflict do nothing;
  insert into public.rank_levels (teacher_id, level, title, threshold) values
    (new.id, 1, 'Rookie', 0), (new.id, 2, 'Explorer', 150), (new.id, 3, 'Achiever', 350),
    (new.id, 4, 'Pro', 650), (new.id, 5, 'Legend', 1000)
  on conflict do nothing;
  insert into public.behavior_skills (teacher_id, name, points, sort_order) values
    (new.id, 'Helping others', 5, 1), (new.id, 'On task', 5, 2), (new.id, 'Great participation', 10, 3),
    (new.id, 'Creative risk', 10, 4), (new.id, 'Clean workspace', 5, 5), (new.id, 'Off task', -5, 6),
    (new.id, 'Phone out', -5, 7), (new.id, 'Late to class', -5, 8);
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep teachers.email in step when a teacher changes their sign-in email.
create or replace function public.handle_user_email_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.teachers set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.teachers enable row level security;
alter table public.teacher_admin_notes enable row level security;
alter table public.hub_settings enable row level security;
alter table public.rank_levels enable row level security;
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.enrollments enable row level security;
alter table public.grade_categories enable row level security;
alter table public.assignments enable row level security;
alter table public.submissions enable row level security;
alter table public.behavior_skills enable row level security;
alter table public.behavior_events enable row level security;
alter table public.student_sessions enable row level security;   -- no policies: functions only
alter table public.student_sign_in_failures enable row level security; -- no policies: functions only
alter table public.audit_log enable row level security;

-- teachers
create policy teachers_select on public.teachers for select to authenticated
  using (id = (select auth.uid()) or (select public.is_owner()));
create policy teachers_update on public.teachers for update to authenticated
  using (id = (select auth.uid()) or (select public.is_owner()))
  with check (id = (select auth.uid()) or (select public.is_owner()));
create policy teachers_owner_delete on public.teachers for delete to authenticated
  using ((select public.is_owner()));

-- owner notes
create policy admin_notes_owner on public.teacher_admin_notes for all to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));

-- hub settings, rank ladder, praise buttons: teacher-scoped
create policy hub_settings_select on public.hub_settings for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy hub_settings_write on public.hub_settings for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));

create policy rank_levels_select on public.rank_levels for select to anon, authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner())
         or teacher_id in (select s.teacher_id from public.students s where s.id = (select public.current_student_id())));
create policy rank_levels_write on public.rank_levels for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));

create policy behavior_skills_select on public.behavior_skills for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy behavior_skills_write on public.behavior_skills for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));

-- classes
create policy classes_select on public.classes for select to anon, authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()) or public.student_in_class(id));
create policy classes_write on public.classes for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));

-- students (pin_hash and lockout columns are not granted to API roles, see below)
create policy students_select on public.students for select to anon, authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()) or id = (select public.current_student_id()));
create policy students_write on public.students for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));

-- enrollments
create policy enrollments_select on public.enrollments for select to anon, authenticated
  using (public.owns_class(class_id) or (select public.is_owner()) or student_id = (select public.current_student_id()));
create policy enrollments_write on public.enrollments for all to authenticated
  using (public.owns_class(class_id) or (select public.is_owner()))
  with check ((public.owns_class(class_id) and public.owns_student(student_id) and (select public.teacher_can_write()))
              or (select public.is_owner()));

-- grade categories
create policy grade_categories_select on public.grade_categories for select to anon, authenticated
  using (public.owns_class(class_id) or (select public.is_owner()) or public.student_in_class(class_id));
create policy grade_categories_write on public.grade_categories for all to authenticated
  using (public.owns_class(class_id) or (select public.is_owner()))
  with check ((public.owns_class(class_id) and (select public.teacher_can_write())) or (select public.is_owner()));

-- assignments (students see published ones in their classes)
create policy assignments_select on public.assignments for select to anon, authenticated
  using (public.owns_class(class_id) or (select public.is_owner()) or (published and public.student_in_class(class_id)));
create policy assignments_write on public.assignments for all to authenticated
  using (public.owns_class(class_id) or (select public.is_owner()))
  with check ((public.owns_class(class_id) and (select public.teacher_can_write())) or (select public.is_owner()));

-- submissions (students read their own; they turn work in through a function later)
create policy submissions_select on public.submissions for select to anon, authenticated
  using (public.owns_assignment(assignment_id) or (select public.is_owner()) or student_id = (select public.current_student_id()));
create policy submissions_write on public.submissions for all to authenticated
  using (public.owns_assignment(assignment_id) or (select public.is_owner()))
  with check ((public.owns_assignment(assignment_id) and public.owns_student(student_id) and (select public.teacher_can_write()))
              or (select public.is_owner()));

-- behavior events (students read their own points history)
create policy behavior_events_select on public.behavior_events for select to anon, authenticated
  using (public.owns_class(class_id) or (select public.is_owner()) or student_id = (select public.current_student_id()));
create policy behavior_events_write on public.behavior_events for all to authenticated
  using (public.owns_class(class_id) or (select public.is_owner()))
  with check ((public.owns_class(class_id) and public.owns_student(student_id) and (select public.teacher_can_write()))
              or (select public.is_owner()));

-- audit log: owner reads; nobody edits or deletes through the API
create policy audit_log_owner_select on public.audit_log for select to authenticated
  using ((select public.is_owner()));
create policy audit_log_insert on public.audit_log for insert to authenticated
  with check (actor_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Column privileges: hide PIN hashes and lockout state from the API
-- ---------------------------------------------------------------------------

revoke all on public.students from anon, authenticated;
grant select (id, teacher_id, first_name, last_name, avatar_color, pin_set_at, created_at)
  on public.students to anon, authenticated;
grant insert (teacher_id, first_name, last_name, avatar_color) on public.students to authenticated;
grant update (first_name, last_name, avatar_color) on public.students to authenticated;
grant delete on public.students to authenticated;

revoke all on public.student_sessions, public.student_sign_in_failures from anon, authenticated;
revoke update, delete on public.audit_log from anon, authenticated;
revoke all on public.teachers from anon;
revoke all on public.teacher_admin_notes, public.hub_settings, public.behavior_skills from anon;
revoke insert, update, delete on public.classes, public.enrollments, public.grade_categories,
  public.assignments, public.submissions, public.behavior_events, public.rank_levels from anon;

-- ---------------------------------------------------------------------------
-- Views (totals are calculated, never stored)
-- ---------------------------------------------------------------------------

create view public.student_points with (security_invoker = true) as
  select e.student_id, e.class_id, coalesce(sum(e.points), 0)::int as points,
         coalesce(sum(e.points) filter (where e.created_at >= date_trunc('day', now())), 0)::int as points_today
  from public.behavior_events e
  group by e.student_id, e.class_id;

grant select on public.student_points to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Functions the pages call
-- ---------------------------------------------------------------------------

-- Account summary for the signed-in teacher: trial days left, can they write.
create or replace function public.my_account()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.teachers;
  v_state text;
begin
  select * into t from public.teachers where id = auth.uid();
  if not found then
    return null;
  end if;
  v_state := case
    when t.status = 'trial' and t.trial_ends_at <= now() then 'trial_ended'
    else t.status end;
  return jsonb_build_object(
    'id', t.id, 'email', t.email, 'role', t.role, 'status', t.status, 'state', v_state,
    'plan', t.plan, 'trial_ends_at', t.trial_ends_at,
    'trial_days_left', greatest(0, ceil(extract(epoch from (t.trial_ends_at - now())) / 86400))::int,
    'can_write', public.teacher_can_write(t.id),
    'onboarded', t.onboarded_at is not null, 'onboarding_step', t.onboarding_step);
end;
$$;

-- Record that the teacher opened the hub (feeds "last active" in /admin).
create or replace function public.touch_teacher()
returns void language sql volatile security definer set search_path = '' as $$
  update public.teachers set last_active_at = now()
  where id = auth.uid() and (last_active_at is null or last_active_at < now() - interval '5 minutes');
$$;

-- Save everything from the setup wizard in one go.
-- p: { first, last, title, callme, photo, color, school, district, grades[], subjects[],
--      periods: [{ name, course, start, end, code, students: ["First Last", ...] }],
--      hidden[], scale, cats: [[name, weight], ...], points, ranks, feedApproval, parentReports }
create or replace function public.save_setup(p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_per jsonb;
  v_name text;
  v_class uuid;
  v_code text;
  v_student uuid;
  v_sname text;
  v_cat jsonb;
  v_first text;
  v_last text;
  v_i int := 0;
  v_j int;
  v_classes jsonb := '[]';
  v_colors constant text[] := array['#FFC83D', '#8EE6A6', '#B9A6FF', '#FF9EC7', '#9ED8FF', '#FFB38A'];
begin
  if v_uid is null or not exists (select 1 from public.teachers where id = v_uid) then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if not public.teacher_can_write(v_uid) then
    raise exception 'Your free trial has ended. Add a plan to keep editing.' using errcode = '42501';
  end if;
  if length(coalesce(p ->> 'photo', '')) > 300000 then
    raise exception 'Profile photo is too large';
  end if;

  update public.teachers set
    first_name = left(coalesce(p ->> 'first', first_name), 60),
    last_name = left(coalesce(p ->> 'last', last_name), 60),
    title = left(coalesce(p ->> 'title', ''), 20),
    call_me = left(coalesce(nullif(p ->> 'callme', ''), ''), 60),
    photo_url = case when coalesce(p ->> 'photo', '') ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' then p ->> 'photo' end,
    avatar_color = coalesce(nullif(p ->> 'color', ''), avatar_color),
    school_name = left(coalesce(p ->> 'school', ''), 120),
    district = left(coalesce(p ->> 'district', ''), 120),
    grade_levels = coalesce(array(select jsonb_array_elements_text(p -> 'grades')), '{}'),
    subjects = coalesce(array(select jsonb_array_elements_text(p -> 'subjects')), '{}'),
    onboarding_step = 7,
    onboarded_at = coalesce(onboarded_at, now())
  where id = v_uid;

  insert into public.hub_settings (teacher_id, hidden_tabs, grading_scale, points_on, ranks_on, feed_approval, parent_reports)
  values (v_uid,
          coalesce(array(select jsonb_array_elements_text(p -> 'hidden')), '{}'),
          coalesce(nullif(p ->> 'scale', ''), 'letter'),
          coalesce((p ->> 'points')::boolean, true), coalesce((p ->> 'ranks')::boolean, true),
          coalesce((p ->> 'feedApproval')::boolean, true), coalesce((p ->> 'parentReports')::boolean, true))
  on conflict (teacher_id) do update set
    hidden_tabs = excluded.hidden_tabs, grading_scale = excluded.grading_scale,
    points_on = excluded.points_on, ranks_on = excluded.ranks_on,
    feed_approval = excluded.feed_approval, parent_reports = excluded.parent_reports,
    updated_by = 'teacher';

  for v_per in select * from jsonb_array_elements(coalesce(p -> 'periods', '[]')) loop
    v_i := v_i + 1;
    v_name := left(coalesce(nullif(trim(v_per ->> 'name'), ''), 'Period ' || v_i), 80);
    v_code := upper(regexp_replace(coalesce(v_per ->> 'code', ''), '[^A-Za-z0-9]', '', 'g'));

    -- Re-running setup updates the class with the same code instead of duplicating it.
    select id into v_class from public.classes where teacher_id = v_uid and join_code = v_code;
    if v_class is null then
      if v_code !~ '^[A-Z0-9]{4,10}$' or exists (select 1 from public.classes where join_code = v_code) then
        v_code := public.new_join_code();
      end if;
      insert into public.classes (teacher_id, name, course, start_time, end_time, join_code, sort_order)
      values (v_uid, v_name, left(coalesce(v_per ->> 'course', ''), 80),
              nullif(v_per ->> 'start', '')::time, nullif(v_per ->> 'end', '')::time, v_code, v_i)
      returning id into v_class;

      for v_cat in select * from jsonb_array_elements(coalesce(p -> 'cats', '[]')) loop
        insert into public.grade_categories (class_id, name, weight, sort_order)
        values (v_class, left(coalesce(v_cat ->> 0, 'Category'), 60),
                least(100, greatest(0, coalesce((v_cat ->> 1)::numeric, 0))),
                (select count(*) from public.grade_categories where class_id = v_class));
      end loop;
    else
      update public.classes set name = v_name, course = left(coalesce(v_per ->> 'course', ''), 80),
        start_time = nullif(v_per ->> 'start', '')::time, end_time = nullif(v_per ->> 'end', '')::time,
        sort_order = v_i
      where id = v_class;
    end if;

    v_j := 0;
    for v_sname in select trim(x) from jsonb_array_elements_text(coalesce(v_per -> 'students', '[]')) x loop
      continue when v_sname = '';
      v_j := v_j + 1;
      v_first := left(split_part(v_sname, ' ', 1), 60);
      v_last := left(trim(substr(v_sname, length(split_part(v_sname, ' ', 1)) + 1)), 60);
      continue when exists (
        select 1 from public.enrollments e join public.students s on s.id = e.student_id
        where e.class_id = v_class and lower(s.first_name) = lower(v_first) and lower(s.last_name) = lower(v_last));
      insert into public.students (teacher_id, first_name, last_name, avatar_color)
      values (v_uid, v_first, v_last, v_colors[1 + (v_j % 6)])
      returning id into v_student;
      insert into public.enrollments (class_id, student_id) values (v_class, v_student);
    end loop;

    v_classes := v_classes || jsonb_build_object('id', v_class, 'name', v_name, 'code', v_code);
  end loop;

  return jsonb_build_object('classes', v_classes);
end;
$$;

-- Add students to a class from pasted names. Returns the new students.
create or replace function public.add_students(p_class uuid, p_names text[])
returns setof jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_first text;
  v_last text;
  v_id uuid;
  v_n int := 0;
  v_colors constant text[] := array['#FFC83D', '#8EE6A6', '#B9A6FF', '#FF9EC7', '#9ED8FF', '#FFB38A'];
begin
  if not public.owns_class(p_class) or not public.teacher_can_write(v_uid) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  foreach v_name in array p_names loop
    v_name := trim(regexp_replace(v_name, '\s+', ' ', 'g'));
    continue when v_name = '';
    v_n := v_n + 1;
    v_first := left(split_part(v_name, ' ', 1), 60);
    v_last := left(trim(substr(v_name, length(split_part(v_name, ' ', 1)) + 1)), 60);
    insert into public.students (teacher_id, first_name, last_name, avatar_color)
    values (v_uid, v_first, v_last, v_colors[1 + (v_n % 6)]) returning id into v_id;
    insert into public.enrollments (class_id, student_id) values (p_class, v_id);
    return next jsonb_build_object('id', v_id, 'first_name', v_first, 'last_name', v_last);
  end loop;
end;
$$;

-- Give students new 4-digit PINs. The PINs are returned once, for printing
-- login cards, and only their bcrypt hashes are stored.
create or replace function public.reset_student_pins(p_class uuid, p_students uuid[] default null, p_only_missing boolean default false)
returns table (student_id uuid, first_name text, last_name text, pin text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  v_pin text;
begin
  if not public.owns_class(p_class) or not public.teacher_can_write() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  for r in
    select s.id, s.first_name, s.last_name, s.pin_hash
    from public.students s join public.enrollments e on e.student_id = s.id
    where e.class_id = p_class and e.status = 'active'
      and (p_students is null or s.id = any (p_students))
      and (not p_only_missing or s.pin_hash is null)
    order by s.first_name, s.last_name
  loop
    v_pin := lpad(((get_byte(extensions.gen_random_bytes(1), 0) * 256
                    + get_byte(extensions.gen_random_bytes(1), 0)) % 10000)::text, 4, '0');
    update public.students set pin_hash = extensions.crypt(v_pin, extensions.gen_salt('bf', 8)),
      pin_set_at = now(), failed_pin_attempts = 0, locked_until = null
    where id = r.id;
    delete from public.student_sessions where public.student_sessions.student_id = r.id;
    student_id := r.id; first_name := r.first_name; last_name := r.last_name; pin := v_pin;
    return next;
  end loop;
  insert into public.audit_log (action, teacher_id, details)
  values ('reset_student_pins', auth.uid(), jsonb_build_object('class_id', p_class, 'count', coalesce(cardinality(p_students), -1)));
end;
$$;

-- Student sign-in: class code + first name (+ last initial if two share a name) + PIN.
-- Returns { token, expires_at, student } or { error }.
create or replace function public.student_sign_in(p_code text, p_name text, p_pin text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_name text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_first text := lower(split_part(v_name, ' ', 1));
  v_init text := lower(left(regexp_replace(substr(v_name, length(split_part(v_name, ' ', 1)) + 1), '[^A-Za-z]', '', 'g'), 1));
  v_class public.classes;
  v_matches int;
  s record;
  v_token text;
  v_expires timestamptz := now() + interval '12 hours';
  v_generic constant jsonb := jsonb_build_object('error', 'wrong', 'message', 'That class code, name or PIN doesn''t match. Check with your teacher.');
begin
  if v_code = '' or v_first = '' or coalesce(p_pin, '') !~ '^\d{4}$' then
    return v_generic;
  end if;

  -- Slow down guessing: 40 failed tries on one class code in 10 minutes pauses it for a bit.
  if (select count(*) from public.student_sign_in_failures f
      where f.join_code = v_code and f.at > now() - interval '10 minutes') >= 40 then
    return jsonb_build_object('error', 'busy', 'message', 'Too many tries for this class. Wait a few minutes, or ask your teacher.');
  end if;

  select * into v_class from public.classes c where c.join_code = v_code and c.archived_at is null;
  if not found then
    insert into public.student_sign_in_failures (join_code) values (v_code);
    return v_generic;
  end if;
  if not public.teacher_can_write(v_class.teacher_id) then
    return jsonb_build_object('error', 'paused', 'message', 'Student sign-in is paused for this class. Let your teacher know.');
  end if;

  select count(*) into v_matches
  from public.students st join public.enrollments e on e.student_id = st.id
  where e.class_id = v_class.id and e.status = 'active' and lower(st.first_name) = v_first
    and (v_init = '' or lower(left(st.last_name, 1)) = v_init);

  if v_matches > 1 then
    return jsonb_build_object('error', 'need_initial', 'message', 'Two students have that name. Add the first letter of your last name, like "Ava B".');
  end if;

  select st.id, st.first_name, st.last_name, st.avatar_color, st.pin_hash, st.locked_until, st.failed_pin_attempts
  into s
  from public.students st join public.enrollments e on e.student_id = st.id
  where e.class_id = v_class.id and e.status = 'active' and lower(st.first_name) = v_first
    and (v_init = '' or lower(left(st.last_name, 1)) = v_init);

  if not found or s.pin_hash is null then
    insert into public.student_sign_in_failures (join_code) values (v_code);
    return v_generic;
  end if;
  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('error', 'locked', 'message', 'Too many wrong PINs. Try again in 15 minutes, or ask your teacher for a new PIN.');
  end if;
  if s.pin_hash <> extensions.crypt(p_pin, s.pin_hash) then
    update public.students set failed_pin_attempts = failed_pin_attempts + 1,
      locked_until = case when failed_pin_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
    where id = s.id;
    insert into public.student_sign_in_failures (join_code) values (v_code);
    return v_generic;
  end if;

  update public.students set failed_pin_attempts = 0, locked_until = null where id = s.id;
  delete from public.student_sessions where expires_at < now();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.student_sessions (token_hash, student_id, class_id, expires_at)
  values (encode(extensions.digest(v_token, 'sha256'), 'hex'), s.id, v_class.id, v_expires);

  return jsonb_build_object('token', v_token, 'expires_at', v_expires,
    'student', jsonb_build_object('id', s.id, 'first_name', s.first_name,
                                  'last_initial', left(s.last_name, 1), 'avatar_color', s.avatar_color));
end;
$$;

create or replace function public.student_sign_out()
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_token text;
begin
  begin
    v_token := current_setting('request.headers', true)::json ->> 'x-student-token';
  exception when others then
    return;
  end;
  if v_token is not null then
    delete from public.student_sessions where token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex');
  end if;
end;
$$;

-- Everything the Student Hub needs about the signed-in student, in one call.
create or replace function public.student_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := public.current_student_id();
  v_class uuid;
  v_out jsonb;
begin
  if v_sid is null then
    return null;
  end if;
  select s.class_id into v_class from public.student_sessions s
  where s.student_id = v_sid and s.token_hash = encode(extensions.digest(
    current_setting('request.headers', true)::json ->> 'x-student-token', 'sha256'), 'hex');

  select jsonb_build_object(
    'student', jsonb_build_object('id', st.id, 'first_name', st.first_name, 'last_initial', left(st.last_name, 1),
                                  'avatar_color', st.avatar_color),
    'class', jsonb_build_object('id', c.id, 'name', c.name, 'course', c.course),
    'teacher', jsonb_build_object('call_me', coalesce(nullif(t.call_me, ''), case when t.title <> '' and t.last_name <> '' then t.title || ' ' || t.last_name end, t.first_name),
                                  'avatar_color', t.avatar_color),
    'settings', jsonb_build_object('points_on', h.points_on, 'ranks_on', h.ranks_on, 'hidden_tabs', h.hidden_tabs),
    'points', coalesce((select sum(e.points) from public.behavior_events e where e.student_id = st.id and e.class_id = c.id), 0),
    'ranks', coalesce((select jsonb_agg(jsonb_build_array(r.threshold, r.title) order by r.threshold)
                       from public.rank_levels r where r.teacher_id = t.id), '[]'),
    'recent_points', coalesce((select jsonb_agg(x order by x ->> 'at' desc) from (
        select jsonb_build_object('label', e.label, 'points', e.points, 'at', e.created_at) x
        from public.behavior_events e where e.student_id = st.id and e.class_id = c.id
        order by e.created_at desc limit 10) q), '[]'),
    'work', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'category', coalesce(g.name, 'Other'), 'weight', coalesce(g.weight, 0), 'due_at', a.due_at,
        'points_possible', a.points_possible, 'status', sub.status, 'score', sub.score, 'feedback', sub.feedback)
        order by g.sort_order nulls last, a.due_at nulls last, a.created_at)
      from public.assignments a
      left join public.grade_categories g on g.id = a.category_id
      left join public.submissions sub on sub.assignment_id = a.id and sub.student_id = st.id
      where a.class_id = c.id and a.published), '[]'))
  into v_out
  from public.students st
  join public.classes c on c.id = v_class
  join public.teachers t on t.id = c.teacher_id
  left join public.hub_settings h on h.teacher_id = t.id
  where st.id = v_sid;
  return v_out;
end;
$$;

-- Function permissions: helpers are callable by API roles (policies need them),
-- teacher functions by signed-in users, student sign-in by anyone.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.is_owner(), public.teacher_can_write(uuid), public.owns_class(uuid),
  public.owns_student(uuid), public.owns_assignment(uuid), public.current_student_id(),
  public.student_in_class(uuid) to anon, authenticated;
grant execute on function public.my_account(), public.touch_teacher(), public.save_setup(jsonb),
  public.add_students(uuid, text[]), public.reset_student_pins(uuid, uuid[], boolean) to authenticated;
grant execute on function public.student_sign_in(text, text, text), public.student_sign_out(),
  public.student_me() to anon, authenticated;

-- Optional, once pg_cron is turned on (Database > Extensions): mark ended trials as paused
-- every night so /admin shows them. Access is already enforced by trial_ends_at.
-- select cron.schedule('pause-ended-trials', '15 3 * * *',
--   $$update public.teachers set status = 'paused' where status = 'trial' and trial_ends_at < now()$$);
-- select cron.schedule('clear-student-sessions', '0 4 * * *',
--   $$delete from public.student_sessions where expires_at < now();
--     delete from public.student_sign_in_failures where at < now() - interval '1 day'$$);
