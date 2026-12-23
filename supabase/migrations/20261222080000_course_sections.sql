-- Course Planner sections: a teacher groups each class's assignments into sections (units, topics, chapters).
-- An assignment saved without a due date stays unpublished, so students and subs don't see it
-- until the teacher puts it on a day of the weekly planner (see the planner code in public/teacher/index.html).

create table public.course_sections (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (id, class_id)
);
create index course_sections_class_idx on public.course_sections (class_id);

-- The class is part of the key, so an assignment can only sit in a section of its own class.
-- Deleting a section keeps its assignments; they go back to "Not in a section".
alter table public.assignments add column section_id uuid;
alter table public.assignments add constraint assignments_section_fk
  foreign key (section_id, class_id) references public.course_sections (id, class_id) on delete set null (section_id);
create index assignments_section_idx on public.assignments (section_id);

alter table public.course_sections enable row level security;
create policy course_sections_select on public.course_sections for select to authenticated
  using (public.owns_class(class_id) or (select public.is_owner()));
create policy course_sections_write on public.course_sections for all to authenticated
  using (public.owns_class(class_id) or (select public.is_owner()))
  with check ((public.owns_class(class_id) and (select public.teacher_can_write())) or (select public.is_owner()));
revoke all on public.course_sections from anon;
