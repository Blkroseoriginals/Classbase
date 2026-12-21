-- Rewards for each level of the praise / demerit ladder. Teachers set them on
-- Praises / Demerits in the Teacher Hub; the Student Hub shows them through student_me().

alter table public.rank_levels
  add column if not exists reward text not null default '' check (char_length(reward) <= 80);

-- Everything the Student Hub needs about the signed-in student, in one call.
create or replace function public.student_me()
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

  select jsonb_build_object(
    'student', jsonb_build_object('id', st.id, 'first_name', st.first_name, 'last_initial', left(st.last_name, 1),
                                  'avatar_color', st.avatar_color),
    'class', jsonb_build_object('id', c.id, 'name', c.name, 'course', c.course),
    'teacher', jsonb_build_object('call_me', coalesce(nullif(t.call_me, ''), case when t.title <> '' and t.last_name <> '' then t.title || ' ' || t.last_name end, t.first_name),
                                  'avatar_color', t.avatar_color),
    'settings', jsonb_build_object('points_on', h.points_on, 'ranks_on', h.ranks_on, 'hidden_tabs', h.hidden_tabs),
    'points', coalesce((select sum(e.points) from public.behavior_events e where e.student_id = st.id and e.class_id = c.id), 0),
    'ranks', coalesce((select jsonb_agg(jsonb_build_array(r.threshold, r.title, r.reward) order by r.threshold)
                       from public.rank_levels r where r.teacher_id = t.id), '[]'),
    'recent_points', coalesce((select jsonb_agg(x order by x ->> 'at' desc) from (
        select jsonb_build_object('label', e.label, 'points', e.points, 'at', e.created_at) x
        from public.behavior_events e where e.student_id = st.id and e.class_id = c.id
        order by e.created_at desc limit 10) q), '[]'),
    'work', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'category', coalesce(g.name, 'Other'), 'weight', coalesce(g.weight, 0), 'due_at', a.due_at,
        'points_possible', a.points_possible, 'status', sub.status, 'score', sub.score, 'feedback', sub.feedback)
        order by g.sort_order nulls last, a.due_at nulls last, a.created_at)
      from public.assignments a
      left join public.grade_categories g on g.id = a.category_id
      left join public.submissions sub on sub.assignment_id = a.id and sub.student_id = st.id
      where a.class_id = c.id and a.published), '[]'))
  into v_out
  from public.students st
  join public.classes c on c.id = v_class
  join public.teachers t on t.id = c.teacher_id
  left join public.hub_settings h on h.teacher_id = t.id
  where st.id = v_sid;
  return v_out;
end;
$$;
