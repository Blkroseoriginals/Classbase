-- Chalk Check: Chalke's latest report on a class (see src/class-check.js). One per class, replaced each time.
-- report names students by id only: { summary, strengths, weaknesses, students, second_look, read }.
create table public.class_checks (
  class_id uuid primary key references public.classes (id) on delete cascade,
  report jsonb not null check (jsonb_typeof(report) = 'object' and pg_column_size(report) <= 200000),
  created_at timestamptz not null default now()
);
alter table public.class_checks enable row level security;
create policy class_checks_select on public.class_checks for select to authenticated
  using (public.owns_class(class_id));
create policy class_checks_write on public.class_checks for all to authenticated
  using (public.owns_class(class_id))
  with check (public.owns_class(class_id) and (select public.teacher_can_write()));
revoke all on public.class_checks from anon;

-- A report describes each student's work, so it goes when a student's records are deleted.
create or replace function public.drop_class_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.class_checks where class_id = old.class_id;
  return null;
end;
$$;
revoke execute on function public.drop_class_check() from public, anon, authenticated;
create trigger enrollments_drop_class_check after delete on public.enrollments
  for each row execute function public.drop_class_check();

-- Each check costs money, so runs are counted here, where teachers can't change them.
create table public.class_check_runs (
  id bigint generated always as identity primary key,
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  class_id uuid not null references public.classes (id) on delete cascade,
  at timestamptz not null default now()
);
create index class_check_runs_idx on public.class_check_runs (teacher_id, at);
create index class_check_runs_class_idx on public.class_check_runs (class_id);
alter table public.class_check_runs enable row level security;
revoke all on public.class_check_runs from anon, authenticated;

-- Counts a run and answers 'ok', or says why it can't start: 'missing', 'readonly', 'wait' or 'limit'.
create or replace function public.start_class_check(p_class uuid)
returns text language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.owns_class(p_class) then return 'missing'; end if;
  if not public.teacher_can_write() then return 'readonly'; end if;
  perform pg_advisory_xact_lock(hashtext('class_check' || auth.uid()::text));
  delete from public.class_check_runs where teacher_id = auth.uid() and at < now() - interval '1 day';
  if exists (select 1 from public.class_check_runs where class_id = p_class and at > now() - interval '1 minute') then return 'wait'; end if;
  if (select count(*) from public.class_check_runs where teacher_id = auth.uid()) >= 20 then return 'limit'; end if;
  insert into public.class_check_runs (teacher_id, class_id) values (auth.uid(), p_class);
  return 'ok';
end;
$$;
revoke execute on function public.start_class_check(uuid) from public, anon, authenticated;
grant execute on function public.start_class_check(uuid) to authenticated;
