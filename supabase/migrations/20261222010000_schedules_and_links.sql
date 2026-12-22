-- 1. Bell schedules for School & Prep and the day timeline in the Teacher Hub's top bar.
-- Each teacher has one main (regular) schedule and any number of alternates, such as
-- short or minimum days, used on the weekdays or dates they pick.
-- A block can be a period (P1) or, for teachers without periods, a subject or activity (Reading, Recess).
-- blocks: [{ "label": "P1", "start": "07:45", "end": "08:40", "what": "<class id> | class | prep | lunch | recess | specials | duty | break | other" }]
-- off_dates (kept on the main schedule): days with no school, such as holidays and breaks.

create table public.bell_schedules (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  is_main boolean not null default false,
  weekdays smallint[] not null default '{}' check (weekdays <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  dates date[] not null default '{}' check (cardinality(dates) <= 200),
  off_dates date[] not null default '{}' check (cardinality(off_dates) <= 366),
  blocks jsonb not null default '[]' check (jsonb_typeof(blocks) = 'array' and jsonb_array_length(blocks) <= 24),
  sort_order int not null default 0,
  updated_at timestamptz not null default now()
);
create index bell_schedules_teacher_idx on public.bell_schedules (teacher_id);
create unique index bell_schedules_one_main on public.bell_schedules (teacher_id) where is_main;

alter table public.bell_schedules enable row level security;
create policy bell_schedules_select on public.bell_schedules for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy bell_schedules_write on public.bell_schedules for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));
revoke all on public.bell_schedules from anon;

-- 2. Resources: links to the other tools a teacher uses outside Omnichalk, such as Kahoot or Quizlet.
create table public.teacher_links (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  url text not null check (char_length(url) <= 2000 and url ~* '^https?://[^\s]+$'),
  category text not null default '' check (char_length(category) <= 30),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index teacher_links_teacher_idx on public.teacher_links (teacher_id);

alter table public.teacher_links enable row level security;
create policy teacher_links_select on public.teacher_links for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy teacher_links_write on public.teacher_links for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));
revoke all on public.teacher_links from anon;
