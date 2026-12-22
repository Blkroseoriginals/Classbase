-- CFAs (common formative assessments) with the state standards they measure.
-- standards: [{ "c": "5.NF.1", "t": "Add and subtract fractions with unlike denominators ..." }]
-- state, grade and subject record where the standards came from (see public/standards/).

create table public.cfas (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  class_id uuid references public.classes (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  given_on date,
  state text not null default '' check (char_length(state) <= 40),
  grade text not null default '' check (char_length(grade) <= 3),
  subject text not null default '' check (char_length(subject) <= 20),
  standards jsonb not null default '[]' check (jsonb_typeof(standards) = 'array' and jsonb_array_length(standards) <= 60),
  created_at timestamptz not null default now()
);
create index cfas_teacher_idx on public.cfas (teacher_id);

alter table public.cfas enable row level security;
create policy cfas_select on public.cfas for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy cfas_write on public.cfas for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));
revoke all on public.cfas from anon;
