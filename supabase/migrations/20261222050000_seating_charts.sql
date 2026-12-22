-- Seating charts: one per class. layout holds the room's tables and desks, seats maps seats to students.
-- layout: {"items":[{"id":"t1","kind":"round|square|rect|desk|row|teacher|door|board","x":50,"y":40,"r":0,"n":6,"w":12}]}
--   x, y are the item's center as a percent of room width (the room is 100 wide and 70 tall); r is degrees; n is seats.
-- seats: {"t1.0": "<student uuid>", ...}
create table public.seating_charts (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  class_id uuid not null references public.classes (id) on delete cascade,
  layout jsonb not null default '{"items":[]}' check (jsonb_typeof(layout) = 'object' and pg_column_size(layout) <= 60000),
  seats jsonb not null default '{}' check (jsonb_typeof(seats) = 'object' and pg_column_size(seats) <= 30000),
  updated_at timestamptz not null default now(),
  unique (class_id)
);
create index seating_charts_teacher_idx on public.seating_charts (teacher_id);

alter table public.seating_charts enable row level security;
create policy seating_select on public.seating_charts for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy seating_write on public.seating_charts for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check (((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()))
    and exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = seating_charts.teacher_id));
revoke all on public.seating_charts from anon;
