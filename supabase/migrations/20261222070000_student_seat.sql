-- A signed-in student's own seat number from their class's seating chart, and nothing about classmates:
-- it returns the room's tables (layout, which holds no student data) and the student's own seat key only.
-- Seats are numbered 1, 2, 3 in layout order, the same numbering the Teacher Hub draws
-- (see public/assets/seating.js: round, square, rect and row items have n seats, a desk has 1, others 0).
create or replace function public.student_seat()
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
  if v_class is null then
    return null;
  end if;

  with chart as (
    select layout, seats from public.seating_charts where class_id = v_class
  ), items as (
    select t.ord, t.it ->> 'id' as id,
      case when t.it ->> 'kind' = 'desk' then 1
           when t.it ->> 'kind' in ('round', 'square', 'rect', 'row') then greatest(coalesce((t.it ->> 'n')::int, 0), 0)
           else 0 end as n
    from chart, jsonb_array_elements(coalesce(chart.layout -> 'items', '[]'::jsonb)) with ordinality as t(it, ord)
  ), numbered as (
    select id, n, coalesce(sum(n) over (order by ord rows between unbounded preceding and 1 preceding), 0) as base from items
  ), mine as (
    select s.key from chart, jsonb_each_text(chart.seats) as s(key, value) where s.value = v_sid::text limit 1
  )
  select jsonb_build_object(
    'seat', (select nb.base + split_part(m.key, '.', 2)::int + 1
             from mine m join numbered nb on nb.id = split_part(m.key, '.', 1)
             where split_part(m.key, '.', 2) ~ '^\d+$' and split_part(m.key, '.', 2)::int < nb.n),
    'seats', (select coalesce(sum(n), 0) from items),
    'seat_key', (select m.key from mine m),
    'room', (select layout from chart))
  into v_out;
  return v_out;
end;
$$;
revoke execute on function public.student_seat() from public;
grant execute on function public.student_seat() to anon, authenticated;
