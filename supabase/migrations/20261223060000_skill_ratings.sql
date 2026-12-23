-- Strengths & Weaknesses: the teacher's star ratings, 0 (needs the most help) to 5 (strongest).
-- A rating is about a standard from a CFA or a topic the teacher typed, for one student or,
-- when student_id is null, the whole class. Only the teacher sees them.
create table public.skill_ratings (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  student_id uuid references public.students (id) on delete cascade,
  code text not null default '' check (char_length(code) <= 60),
  title text not null check (char_length(title) between 1 and 1000),
  stars smallint not null check (stars between 0 and 5),
  note text not null default '' check (char_length(note) <= 500),
  updated_at timestamptz not null default now()
);
create index skill_ratings_class_idx on public.skill_ratings (class_id);
create index skill_ratings_student_idx on public.skill_ratings (student_id);

alter table public.skill_ratings enable row level security;
create policy skill_ratings_select on public.skill_ratings for select to authenticated
  using (public.owns_class(class_id));
create policy skill_ratings_write on public.skill_ratings for all to authenticated
  using (public.owns_class(class_id))
  with check (public.owns_class(class_id) and (select public.teacher_can_write())
    and (student_id is null or public.owns_student(student_id)));
revoke all on public.skill_ratings from anon;
