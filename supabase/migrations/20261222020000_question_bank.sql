-- Question Bank: teacher-made categories and questions of four types, used by the Arcade.
-- data by type:
--   mc      { "options": ["36", "42", ...], "answer": 1 }
--   fill    { "answers": ["17"] }                       accepted answers, not case-sensitive
--   puzzle  { "style": "order", "items": [...] }         items in the right order
--           { "style": "match", "pairs": [["Triangle", "3"], ...] }
--   image   { "src": "data:image/...", "targets": [{ "label": "Triangle", "x": 25, "y": 77, "r": 12 }] }
--           x, y and r are percent of the picture's width and height

create table public.question_categories (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create unique index question_categories_name on public.question_categories (teacher_id, lower(name));

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  category_id uuid not null references public.question_categories (id) on delete cascade,
  type text not null check (type in ('mc', 'fill', 'puzzle', 'image')),
  prompt text not null check (char_length(prompt) between 1 and 300),
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 700000),
  sort_order int not null default 0,
  updated_at timestamptz not null default now()
);
create index questions_teacher_idx on public.questions (teacher_id);
create index questions_category_idx on public.questions (category_id);

alter table public.question_categories enable row level security;
alter table public.questions enable row level security;
create policy question_categories_select on public.question_categories for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy question_categories_write on public.question_categories for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));
create policy questions_select on public.questions for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy questions_write on public.questions for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));
revoke all on public.question_categories, public.questions from anon;

-- Every teacher starts with a "Math basics" category that shows each question type.
create function public.seed_question_bank(t uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  if exists (select 1 from public.question_categories where teacher_id = t) then return; end if;
  insert into public.question_categories (teacher_id, name, sort_order) values (t, 'Math basics', 1) returning id into c;
  insert into public.questions (teacher_id, category_id, type, prompt, data, sort_order) values
    (t, c, 'mc', 'What is 6 × 7?', '{"options": ["36", "42", "48", "54"], "answer": 1}'::jsonb, 1),
    (t, c, 'mc', 'Which number is even?', '{"options": ["13", "21", "28", "35"], "answer": 2}'::jsonb, 2),
    (t, c, 'fill', '9 + 8 = ___', '{"answers": ["17"]}'::jsonb, 3),
    (t, c, 'fill', 'Half of 50 is ___', '{"answers": ["25", "twenty-five", "twenty five"]}'::jsonb, 4),
    (t, c, 'puzzle', 'Put these numbers in order from smallest to largest', '{"style": "order", "items": ["0.5", "3/4", "1", "1.5"]}'::jsonb, 5),
    (t, c, 'puzzle', 'Match each shape to its number of sides', '{"style": "match", "pairs": [["Triangle", "3"], ["Square", "4"], ["Pentagon", "5"], ["Hexagon", "6"]]}'::jsonb, 6),
    (t, c, 'image', 'Find each shape on the picture', '{"src": "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20600%20400%22%3E%3Crect%20width%3D%22600%22%20height%3D%22400%22%20fill%3D%22%23FDF5DE%22%2F%3E%3Cg%20stroke%3D%22%23141414%22%20stroke-width%3D%226%22%20stroke-linejoin%3D%22round%22%3E%3Ccircle%20cx%3D%22150%22%20cy%3D%22105%22%20r%3D%2270%22%20fill%3D%22%23F2642A%22%2F%3E%3Crect%20x%3D%22380%22%20y%3D%2235%22%20width%3D%22140%22%20height%3D%22140%22%20fill%3D%22%232F4BF0%22%2F%3E%3Cpolygon%20points%3D%22150%2C225%2075%2C365%20225%2C365%22%20fill%3D%22%23F5CB2E%22%2F%3E%3Cpolygon%20points%3D%22525%2C295%20487.5%2C360%20412.5%2C360%20375%2C295%20412.5%2C230%20487.5%2C230%22%20fill%3D%22%238EE6A6%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E", "targets": [{"label": "Triangle", "x": 25, "y": 77, "r": 12}, {"label": "Hexagon", "x": 75, "y": 74, "r": 12}]}'::jsonb, 7);
end $$;
revoke all on function public.seed_question_bank(uuid) from public, anon, authenticated;

create function public.seed_question_bank_trigger() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.seed_question_bank(new.id);
  return new;
end $$;
revoke all on function public.seed_question_bank_trigger() from public, anon, authenticated;
create trigger teachers_seed_question_bank after insert on public.teachers
  for each row execute function public.seed_question_bank_trigger();

select public.seed_question_bank(id) from public.teachers;
