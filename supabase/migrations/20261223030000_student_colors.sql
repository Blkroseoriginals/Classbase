-- The colors a student picks for their hub: {"side": "#rrggbb", "top": "#rrggbb", "bg": "#rrggbb"}.
-- A missing key means that part keeps its original color.
alter table public.students add column colors jsonb constraint students_colors_ok check (
  jsonb_typeof(colors) = 'object' and colors - array['side', 'top', 'bg'] = '{}'
  and coalesce(colors ->> 'side', '#000000') ~ '^#[0-9a-f]{6}$'
  and coalesce(colors ->> 'top', '#000000') ~ '^#[0-9a-f]{6}$'
  and coalesce(colors ->> 'bg', '#000000') ~ '^#[0-9a-f]{6}$');

create or replace function public.student_colors()
returns jsonb language sql stable security definer set search_path = '' as $$
  select colors from public.students where id = public.current_student_id();
$$;

-- False when signed out.
create or replace function public.student_set_colors(p_colors jsonb)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.students set colors = p_colors where id = public.current_student_id();
  return found;
end;
$$;

revoke execute on function public.student_colors(), public.student_set_colors(jsonb) from public, anon, authenticated;
grant execute on function public.student_colors(), public.student_set_colors(jsonb) to anon, authenticated;
