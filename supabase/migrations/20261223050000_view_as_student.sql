-- "View as Student" in the Teacher Hub: everything the Student Hub loads for one student, read-only.
-- It runs the student's own functions under a session that exists only inside this call, so the
-- teacher sees exactly what the student would. The token is never returned, so nothing can be
-- changed with it. Null when the student isn't in one of the caller's classes.
create or replace function public.view_as_student(p_student uuid, p_class uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_headers text := current_setting('request.headers', true);
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
  v_hash text := encode(extensions.digest(v_token, 'sha256'), 'hex');
  v_out jsonb;
begin
  if not public.owns_student(p_student) or not public.owns_class(p_class)
     or not exists (select 1 from public.enrollments e where e.student_id = p_student and e.class_id = p_class) then
    return null;
  end if;
  insert into public.student_sessions (token_hash, student_id, class_id, expires_at)
  values (v_hash, p_student, p_class, now() + interval '1 minute');
  perform set_config('request.headers', json_build_object('x-student-token', v_token)::text, true);
  v_out := jsonb_build_object('me', public.student_me(), 'seat', public.student_seat(), 'cover', public.student_cover(),
    'photo', public.student_photo(), 'colors', public.student_colors(), 'files', public.student_work(), 'hall', public.student_hall_pass());
  perform set_config('request.headers', coalesce(v_headers, ''), true);
  delete from public.student_sessions where token_hash = v_hash;
  return v_out;
end;
$$;
revoke execute on function public.view_as_student(uuid, uuid) from public, anon, authenticated;
grant execute on function public.view_as_student(uuid, uuid) to authenticated;
