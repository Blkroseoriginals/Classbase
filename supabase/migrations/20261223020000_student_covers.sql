-- The cover image across the top of a student's Home. Only that student sees it in the hub;
-- their teacher can read and delete it. The browser shrinks and re-saves the picture first
-- (public/student/index.html), which also drops the camera's location data.

create table public.student_covers (
  student_id uuid primary key references public.students (id) on delete cascade,
  -- 'preset:0', 'preset:1', or the picture itself
  cover text not null check (cover ~ '^preset:[0-9]$' or (cover ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' and length(cover) <= 400000)),
  updated_at timestamptz not null default now()
);
alter table public.student_covers enable row level security;
create policy student_covers_select on public.student_covers for select to authenticated using (public.owns_student(student_id));
create policy student_covers_delete on public.student_covers for delete to authenticated using (public.owns_student(student_id));
revoke all on public.student_covers from anon;
revoke insert, update, truncate on public.student_covers from authenticated;

create or replace function public.student_cover()
returns text language sql stable security definer set search_path = '' as $$
  select cover from public.student_covers where student_id = public.current_student_id();
$$;

-- Saves the cover, or goes back to the default with null. False when signed out.
create or replace function public.student_set_cover(p_cover text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid := public.current_student_id();
begin
  if v_sid is null then
    return false;
  end if;
  if p_cover is null then
    delete from public.student_covers where student_id = v_sid;
  else
    insert into public.student_covers (student_id, cover) values (v_sid, p_cover)
    on conflict (student_id) do update set cover = excluded.cover, updated_at = now();
  end if;
  return true;
end;
$$;

revoke execute on function public.student_cover(), public.student_set_cover(text) from public, anon, authenticated;
grant execute on function public.student_cover(), public.student_set_cover(text) to anon, authenticated;
