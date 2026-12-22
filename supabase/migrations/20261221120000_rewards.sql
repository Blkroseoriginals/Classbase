-- Rewards students unlock when their points reach a set total, shown with the
-- point ranks on Praises / Demerits. Each teacher starts with three generic
-- rewards and can add, change or remove them. New sign-ups also get generic
-- rank names that fit any class.

create table public.rewards (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  points int not null check (points >= 0),
  title text not null check (char_length(title) between 1 and 80),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index rewards_teacher_idx on public.rewards (teacher_id);

alter table public.rewards enable row level security;
create policy rewards_select on public.rewards for select to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()));
create policy rewards_write on public.rewards for all to authenticated
  using (teacher_id = (select auth.uid()) or (select public.is_owner()))
  with check ((teacher_id = (select auth.uid()) and (select public.teacher_can_write())) or (select public.is_owner()));
revoke all on public.rewards from anon;

-- Starting rewards for teachers who signed up before this.
insert into public.rewards (teacher_id, points, title, sort_order)
select t.id, v.points, v.title, v.sort_order
from public.teachers t
cross join (values (100, 'Sit anywhere for a day', 1), (200, 'Homework pass', 2),
                   (300, 'Extra credit on any assignment', 3)) as v(points, title, sort_order)
where not exists (select 1 from public.rewards w where w.teacher_id = t.id);

-- Teachers who never renamed their ranks move to the new generic names.
update public.rank_levels r set title = v.new_title
from (values (2, 'Explorer', 'Rising Star'), (3, 'Achiever', 'Go-Getter'), (4, 'Pro', 'Trailblazer')) as v(level, old_title, new_title)
where r.level = v.level and r.title = v.old_title;

-- New sign-up (email or Google) -> teacher row on a 30-day trial, with default
-- settings, rank ladder, rewards and praise / demerit buttons.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_first text := coalesce(nullif(m ->> 'first_name', ''), nullif(m ->> 'given_name', ''),
                           split_part(coalesce(m ->> 'full_name', m ->> 'name', ''), ' ', 1), '');
  v_last text := coalesce(nullif(m ->> 'last_name', ''), nullif(m ->> 'family_name', ''),
                          nullif(regexp_replace(coalesce(m ->> 'full_name', m ->> 'name', ''), '^\S+\s*', ''), ''), '');
begin
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;
  insert into public.teachers (id, email, first_name, last_name, grade_levels)
  values (new.id, new.email, left(v_first, 60), left(v_last, 60),
          case when m ? 'grade_band' then array[m ->> 'grade_band'] else '{}' end)
  on conflict (id) do nothing;
  insert into public.hub_settings (teacher_id) values (new.id) on conflict do nothing;
  insert into public.rank_levels (teacher_id, level, title, threshold) values
    (new.id, 1, 'Rookie', 0), (new.id, 2, 'Rising Star', 150), (new.id, 3, 'Go-Getter', 350),
    (new.id, 4, 'Trailblazer', 650), (new.id, 5, 'Legend', 1000)
  on conflict do nothing;
  insert into public.rewards (teacher_id, points, title, sort_order) values
    (new.id, 100, 'Sit anywhere for a day', 1), (new.id, 200, 'Homework pass', 2),
    (new.id, 300, 'Extra credit on any assignment', 3);
  insert into public.behavior_skills (teacher_id, name, points, sort_order) values
    (new.id, 'Helping others', 5, 1), (new.id, 'On task', 5, 2), (new.id, 'Great participation', 10, 3),
    (new.id, 'Creative risk', 10, 4), (new.id, 'Clean workspace', 5, 5), (new.id, 'Off task', -5, 6),
    (new.id, 'Phone out', -5, 7), (new.id, 'Late to class', -5, 8);
  return new;
end;
$$;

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
    'ranks', coalesce((select jsonb_agg(jsonb_build_array(r.threshold, r.title) order by r.threshold)
                       from public.rank_levels r where r.teacher_id = t.id), '[]'),
    'rewards', coalesce((select jsonb_agg(jsonb_build_array(w.points, w.title) order by w.points, w.sort_order)
                         from public.rewards w where w.teacher_id = t.id), '[]'),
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
