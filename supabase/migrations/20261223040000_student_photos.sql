-- Student profile photos. A new photo waits in `pending` until the teacher approves it; an earlier
-- approved photo keeps showing meanwhile. The browser crops and re-saves the picture first
-- (public/student/index.html), which also drops the camera's location data.

create table public.student_photos (
  student_id uuid primary key references public.students (id) on delete cascade,
  approved text check (approved ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' and length(approved) <= 80000),
  pending text check (pending ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$' and length(pending) <= 80000),
  declined boolean not null default false,
  updated_at timestamptz not null default now()
);
create index student_photos_pending on public.student_photos (student_id) where pending is not null;
alter table public.student_photos enable row level security;
create policy student_photos_select on public.student_photos for select to authenticated using (public.owns_student(student_id));
create policy student_photos_delete on public.student_photos for delete to authenticated using (public.owns_student(student_id));
revoke all on public.student_photos from anon;
revoke insert, update, truncate on public.student_photos from authenticated;

create or replace function public.student_photo()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('approved', approved, 'pending', pending, 'declined', declined)
  from public.student_photos where student_id = public.current_student_id();
$$;

-- Sends a photo to the teacher, or removes the student's photos with null. False when signed out.
create or replace function public.student_set_photo(p_photo text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid := public.current_student_id();
begin
  if v_sid is null then
    return false;
  end if;
  if p_photo is null then
    delete from public.student_photos where student_id = v_sid;
  else
    insert into public.student_photos (student_id, pending) values (v_sid, p_photo)
    on conflict (student_id) do update set pending = excluded.pending, declined = false, updated_at = clock_timestamp();
  end if;
  return true;
end;
$$;

-- The teacher's answer. p_seen is the updated_at of the photo they looked at, so a photo swapped in
-- the meantime is never approved unseen: that returns false.
create or replace function public.review_student_photo(p_student uuid, p_seen timestamptz, p_ok boolean)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.owns_student(p_student) then
    return false;
  end if;
  update public.student_photos
  set approved = case when p_ok then pending else approved end, pending = null, declined = not p_ok, updated_at = clock_timestamp()
  where student_id = p_student and pending is not null and updated_at = p_seen;
  return found;
end;
$$;

-- A photo the teacher picks shows right away and replaces anything waiting.
create or replace function public.teacher_set_student_photo(p_student uuid, p_photo text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_photo is null or not public.owns_student(p_student) then
    return false;
  end if;
  insert into public.student_photos (student_id, approved) values (p_student, p_photo)
  on conflict (student_id) do update set approved = excluded.approved, pending = null, declined = false, updated_at = clock_timestamp();
  return true;
end;
$$;

revoke execute on function public.student_photo(), public.student_set_photo(text), public.review_student_photo(uuid, timestamptz, boolean), public.teacher_set_student_photo(uuid, text) from public, anon, authenticated;
grant execute on function public.student_photo(), public.student_set_photo(text) to anon, authenticated;
grant execute on function public.review_student_photo(uuid, timestamptz, boolean), public.teacher_set_student_photo(uuid, text) to authenticated;
