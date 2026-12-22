-- CTE CFAs record the CTE class (pathway or course) whose standards they use.
-- course: the class name shown to the teacher; course_file: its file under public/standards/<state>/cte/.
alter table public.cfas
  add column course text not null default '' check (char_length(course) <= 160),
  add column course_file text not null default '' check (char_length(course_file) <= 100);
