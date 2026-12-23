-- Row-level security and sign-in checks. Run with scripts/test-db.sh.
-- Each line prints a label and a result; the expected result is in the comment.
\set ON_ERROR_STOP 0
\pset tuples_only on
insert into auth.users values ('11111111-1111-1111-1111-111111111111','a@x.org','{"first_name":"Tyler"}');
insert into auth.users values ('22222222-2222-2222-2222-222222222222','b@x.org','{}');
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select save_setup('{"first":"Tyler","last":"Farias","periods":[{"name":"Period 1","code":"ABC234","students":["Ava Brown","Ava Cole","Mateo Ruiz"]},{"name":"P2","code":"ZZZ999","students":["Liam D"]}],"cats":[["Projects",100]]}'::jsonb)->'classes'->0->>'name' as first_class_name;
create temp table pins as select * from reset_student_pins((select id from classes where join_code='ABC234'));
grant select on pins to anon;
insert into assignments (class_id, category_id, title, points_possible) select c.id, g.id, 'Poster', 50 from classes c join grade_categories g on g.class_id=c.id where c.join_code='ABC234';
insert into submissions (assignment_id, student_id, status, score) select a.id, s.id, 'graded', 40 from assignments a, students s where s.first_name='Mateo';
insert into submissions (assignment_id, student_id, status, score) select a.id, s.id, 'graded', 30 from assignments a, students s where s.first_name='Ava' and s.last_name='Brown';
insert into behavior_events (class_id, student_id, label, points) select e.class_id, e.student_id, 'On task', 5 from enrollments e;
select 'points view (teacher)', count(*) from student_points;  -- 4
select 'starting rewards (3):', count(*) from rewards;
select 'starter question bank (Math basics, 7):', (select name from question_categories), (select count(*) from questions);
select 'question types (fill,image,mc,puzzle):', string_agg(distinct type, ',' order by type) from questions;
insert into question_categories (teacher_id, name) values ('11111111-1111-1111-1111-111111111111', 'math BASICS');
select 'category names are unique, still (1):', count(*) from question_categories;
insert into questions (teacher_id, category_id, type, prompt) select teacher_id, id, 'essay', 'Why?' from question_categories;
select 'unknown question type refused, still (7):', count(*) from questions;
insert into bell_schedules (teacher_id, name, is_main, blocks) values ('11111111-1111-1111-1111-111111111111', 'Regular day', true, '[{"label":"P1","start":"07:45","end":"08:40","what":"prep"}]');
insert into bell_schedules (teacher_id, name, weekdays, dates) values ('11111111-1111-1111-1111-111111111111', 'Minimum day', '{3}', '{2027-01-08}');
select 'teacher saves bell schedules (2):', count(*) from bell_schedules;
insert into bell_schedules (teacher_id, name, is_main) values ('11111111-1111-1111-1111-111111111111', 'Second main', true);
select 'only one main schedule (1):', count(*) from bell_schedules where is_main;
update bell_schedules set off_dates='{2027-01-18,2027-02-15}' where is_main;
select 'days off saved (2):', cardinality(off_dates) from bell_schedules where is_main;
insert into teacher_links (teacher_id, title, url, category) values ('11111111-1111-1111-1111-111111111111', 'Kahoot!', 'https://kahoot.com', 'Games & quizzes');
select 'teacher saves a resource link (1):', count(*) from teacher_links;
insert into teacher_links (teacher_id, title, url) values ('11111111-1111-1111-1111-111111111111', 'Bad', 'javascript:alert(1)');
select 'non-web link refused, still (1):', count(*) from teacher_links;
update rewards set title='Homework pass!' where points=200;
insert into cfas (teacher_id, title, state, grade, subject, standards) values ('11111111-1111-1111-1111-111111111111', 'Unit 3: Fractions', 'California', '5', 'math', '[{"c":"5.NF.A.1","t":"Add and subtract fractions"}]');
select 'teacher saves a CFA with standards (1, 5.NF.A.1):', count(*), max(standards->0->>'c') from cfas;
insert into cfas (teacher_id, title, state, grade, subject, course, course_file, standards) values ('11111111-1111-1111-1111-111111111111', 'Brand project', 'California', '10', 'cte', 'Design, Visual, and Media Arts', 'design-visual-and-media-arts-abc123', '[{"c":"A1.1","t":"Use digital tools"}]');
select 'teacher saves a CTE CFA (Design, Visual, and Media Arts):', max(course) from cfas where subject = 'cte';
insert into seating_charts (teacher_id, class_id, layout, seats) select '11111111-1111-1111-1111-111111111111', id, '{"items":[{"id":"t1","kind":"round","x":50,"y":35,"r":0,"n":6}]}', '{}' from classes limit 1;
select 'teacher saves a seating chart (1 item):', jsonb_array_length(layout->'items') from seating_charts;
insert into seating_charts (teacher_id, class_id, layout, seats)
  select '11111111-1111-1111-1111-111111111111', e.class_id, '{"items":[{"id":"b1","kind":"board","x":50,"y":3,"n":4},{"id":"d1","kind":"desk","x":10,"y":20},{"id":"t1","kind":"round","x":50,"y":35,"n":6}]}',
    jsonb_build_object('t1.2', st.id::text, 'd1.0', (select s2.id::text from students s2 where s2.first_name = 'Mateo' limit 1))
  from students st join enrollments e on e.student_id = st.id where st.last_name = 'Brown' limit 1
  on conflict (class_id) do update set layout = excluded.layout, seats = excluded.seats;
select 'teacher edits a reward (Homework pass!):', title from rewards where points=200;
-- student sign-in as anon
reset role; set role anon; reset request.jwt.claim.sub;
select 'ambiguous (need_initial):', student_sign_in('abc-234','ava', (select pin from pins where first_name='Mateo'))->>'error';
select 'wrong pin (wrong):', student_sign_in('ABC234','Mateo', '0000')->>'error';
select 'ok (t):', (student_sign_in('ABC234','mateo', (select pin from pins where first_name='Mateo'))->>'token') is not null;
select set_config('request.headers', json_build_object('x-student-token', student_sign_in('ABC234','Ava B', (select pin from pins where last_name='Brown'))->>'token')::text, false) is not null as ava_signed_in;
select 'student sees students (1):', count(*) from students;
select 'student sees own submission (1, 30):', count(*), max(score) from submissions;
select 'student sees classes (1):', count(*) from classes;
select 'student reading teachers (permission denied):'; select count(*) from teachers;
select 'student sees points rows (1):', count(*) from student_points;
select 'student_me:', student_me()->'student'->>'first_name', student_me()->>'points', jsonb_array_length(student_me()->'work'), student_me()->'teacher'->>'call_me';
select 'student_me rewards (3, Homework pass!):', jsonb_array_length(student_me()->'rewards'), student_me()->'rewards'->1->>1;
select 'student_seat (4 of 7, t1.2, 3 items, no seats key):', student_seat()->>'seat', student_seat()->>'seats', student_seat()->>'seat_key', jsonb_array_length(student_seat()->'room'->'items'), student_seat()->'room' ? 'seats';
select 'student cannot read the seating chart (permission denied):'; select seats from seating_charts;
select 'student reading rewards (permission denied):'; select count(*) from rewards;
select 'student reading bell schedules (permission denied):'; select count(*) from bell_schedules;
select 'student reading resource links (permission denied):'; select count(*) from teacher_links;
select 'student reading questions (permission denied):'; select count(*) from questions;
select 'student reading CFAs (permission denied):'; select count(*) from cfas;
select 'student reading seating charts (permission denied):'; select count(*) from seating_charts;
insert into behavior_events (class_id, student_id, points) select class_id, student_id, 100 from enrollments limit 1;
update submissions set score=50;
select 'student cannot write: max score still (30):', max(score) from submissions;
-- lockout
reset request.headers;
select student_sign_in('ABC234','Ava C','0000')->>'error' from generate_series(1,5);
select 'locked after 5 wrong PINs (locked):', student_sign_in('ABC234','Ava C',(select pin from pins where last_name='Cole'))->>'error';
-- paused teacher
reset role;
update teachers set trial_ends_at = now() - interval '1 day' where id='11111111-1111-1111-1111-111111111111';
set role anon;
select 'student sign-in while trial ended (paused):', student_sign_in('ABC234','Mateo',(select pin from pins where first_name='Mateo'))->>'error';
reset role; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select 'trial ended account (trial_ended, false):', my_account()->>'state', my_account()->>'can_write';
select 'trial ended can still read (2):', count(*) from classes;
insert into behavior_events (class_id, student_id, points) select class_id, student_id, 5 from enrollments limit 1;
update teachers set first_name='X' where id=auth.uid();
-- owner
reset role;
update teachers set role='owner' where id='22222222-2222-2222-2222-222222222222';
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'owner sees everything (2, 2):', (select count(*) from classes), (select count(*) from teachers);
update teachers set status='active', trial_ends_at=now()+interval '1 year' where id='11111111-1111-1111-1111-111111111111';
select 'owner sees audit log (1):', count(*) from audit_log;
reset role; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select 'after owner activates (active, true):', my_account()->>'state', my_account()->>'can_write';
update teachers set role='owner' where id=auth.uid();  -- error: only ClassBase can change plan or billing fields
select 'owner notes hidden from teacher (0):', count(*) from teacher_admin_notes;
-- google connections: private to the teacher, read-only once a trial ends, disconnect always works
insert into google_connections (service, google_email, token_cipher) values ('drive', 'a@school.org', 'x.y');
select 'teacher sees own google connection (1):', count(*) from google_connections;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'owner cannot see it (0):', count(*) from google_connections;
insert into google_connections (teacher_id, service, token_cipher) values ('11111111-1111-1111-1111-111111111111', 'calendar', 'x.y');  -- error: row-level security
delete from google_connections;
reset role;
select 'still there after someone else deletes (1):', count(*) from google_connections;
update teachers set status='trial', trial_ends_at = now() - interval '1 day' where id='11111111-1111-1111-1111-111111111111';
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into google_connections (service, token_cipher) values ('calendar', 'x.y');  -- error: row-level security
delete from google_connections;
select 'trial ended can disconnect (0):', count(*) from google_connections;
reset role; set role anon;
select count(*) from google_connections;  -- error: permission denied
-- substitutes: a one-day link shows only the shared class and can write only the sub's note
reset role; reset request.headers;
update teachers set status='active' where id='11111111-1111-1111-1111-111111111111';
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
create temp table sp as select id as class_id, name from classes order by name limit 1; grant select on sp to anon;
insert into sub_plans (teacher_id, general, classes) select auth.uid(), '{"start":"Red folder"}', jsonb_build_object(class_id::text, jsonb_build_object('plan','Finish posters')) from sp;
delete from seating_charts where class_id in (select class_id from sp);
insert into seating_charts (teacher_id, class_id, layout) select auth.uid(), class_id, '{"items":[{"id":"t1","kind":"desk","x":50,"y":40,"r":0,"n":1}]}' from sp;
create temp table pass as select create_sub_pass(jsonb_build_object('name','Pat Lee','day',(now() at time zone 'America/Los_Angeles')::date,'tz','America/Los_Angeles','classes',jsonb_build_array(class_id))) j from sp; grant select on pass to anon;
create temp table later as select create_sub_pass(jsonb_build_object('name','Later','day',(now() at time zone 'America/Los_Angeles')::date + 3,'tz','America/Los_Angeles','grades',true,'points',true,'classes',jsonb_build_array(class_id))) j from sp; grant select on later to anon;
select create_sub_pass(jsonb_build_object('name','Past','day',current_date - 5,'classes',jsonb_build_array(class_id))) from sp;  -- error: pick today or a day in the next six months
select create_sub_pass('{"name":"None","day":"2999-01-01","classes":[]}');  -- error: pick today or a day in the next six months
select token_hash from sub_passes;  -- error: permission denied
update sub_passes set expires_at = now() + interval '1 year';  -- error: permission denied
select 'teacher sees own passes (2):', count(*) from sub_passes;
select 'preview of a later day works (true):', sub_preview((select (j->>'id')::uuid from later))->>'ok';
select 'preview with grades on shows averages (true):', bool_or(s ? 'average') from jsonb_array_elements(sub_preview((select (j->>'id')::uuid from later))->'classes'->0->'students') s;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'someone else sees no passes or plans (0, 0):', (select count(*) from sub_passes), (select count(*) from sub_plans);
select 'someone else cannot preview (null):', sub_preview((select (j->>'id')::uuid from pass)) is null;
select create_sub_pass(jsonb_build_object('name','Thief','day',current_date,'classes',jsonb_build_array(class_id))) from sp;  -- error: pick at least one class (not theirs)
select revoke_sub_pass((select (j->>'id')::uuid from pass));
reset role; reset request.jwt.claim.sub; set role anon;
select 'sub link works after someone else tried to turn it off (true, 1 class, Red folder, Finish posters):', v->>'ok', jsonb_array_length(v->'classes'), v->'general'->>'start', v->'classes'->0->'plan'->>'plan' from (select sub_view(j->>'token') v from pass) q;
select 'sub sees the seating chart (1):', jsonb_array_length(sub_view(j->>'token')->'classes'->0->'seating'->'layout'->'items') from pass;
select 'grades and points hidden by default (f, f):', bool_or(s ? 'average' or s ? 'missing'), bool_or(s ? 'points') from (select sub_view(j->>'token') v from pass) q, jsonb_array_elements(v->'classes'->0->'students') s;
select 'no PIN or class code in what a sub gets (f):', (v::text ~* 'pin_|join_code|code|email') from (select sub_view(j->>'token') v from pass) q;
select 'link for a later day (early):', sub_view(j->>'token')->>'error' from later;
select 'made-up token (invalid):', sub_view(repeat('a', 64))->>'error';
select count(*) from sub_passes;  -- error: permission denied
select count(*) from sub_plans;  -- error: permission denied
select sub_payload((select (j->>'id')::uuid from pass));  -- error: permission denied
select 'sub saves a note (true):', sub_save_note(j->>'token', jsonb_build_array(jsonb_build_object('class_id', null, 'text', 'Great day'), jsonb_build_object('class_id', class_id, 'text', 'All done'), jsonb_build_object('class_id', gen_random_uuid(), 'text', 'not my class'), jsonb_build_object('class_id', class_id, 'text', '  ')))->>'ok' from pass, sp;
select 'note too long (too_long):', sub_save_note(j->>'token', jsonb_build_array(jsonb_build_object('text', repeat('x', 5001))))->>'error' from pass;
select 'note on a later day (early):', sub_save_note(j->>'token', '[{"text":"hi"}]')->>'error' from later;
reset role; update sub_passes set starts_at = starts_at - interval '2 days', expires_at = expires_at - interval '2 days' where sub_name = 'Pat Lee'; set role anon;
select 'link the next day (ended, ended):', sub_view(j->>'token')->>'error', sub_save_note(j->>'token', '[]')->>'error' from pass;
reset role; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select 'teacher keeps the note after the link ends (2, Great day):', jsonb_array_length(notes), notes->0->>'text' from sub_passes where sub_name = 'Pat Lee';
select renew_sub_pass((select (j->>'id')::uuid from pass));  -- error: already ended
create temp table renewed as select renew_sub_pass((select (j->>'id')::uuid from later)) t; grant select on renewed to anon;
reset role; set role anon;
select 'old link after making a new one (invalid), new one (early):', (select sub_view(j->>'token')->>'error' from later), (select sub_view(t)->>'error' from renewed);
reset role; set role authenticated;
select revoke_sub_pass((select (j->>'id')::uuid from later));
reset role; set role anon;
select 'turned off (off):', sub_view(t)->>'error' from renewed;
-- Course Planner sections (the second teacher was made the owner above, so make them an ordinary teacher first)
reset role; alter table teachers disable trigger user; update teachers set role = 'teacher' where id = '22222222-2222-2222-2222-222222222222'; alter table teachers enable trigger user; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111'; select set_config('request.headers', '', false) is not null;
insert into course_sections (class_id, name) select id, 'Unit 1' from classes where join_code = 'ABC234';
insert into assignments (class_id, section_id, title, published) select s.class_id, s.id, 'Saved for later', false from course_sections s;
select 'teacher saves a section and an assignment in it (1, 1):', (select count(*) from course_sections), (select count(*) from assignments where section_id is not null);
insert into assignments (class_id, section_id, title) select c.id, s.id, 'Wrong class' from classes c, course_sections s where c.join_code = 'ZZZ999';  -- error: foreign key
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'someone else sees no sections (0):', count(*) from course_sections;
insert into course_sections (class_id, name) select class_id, 'Not mine' from sp;  -- error: row-level security
reset role; reset request.jwt.claim.sub; set role anon;
select set_config('request.headers', json_build_object('x-student-token', student_sign_in('ABC234','Mateo', (select pin from pins where first_name='Mateo'))->>'token')::text, false) is not null as mateo_signed_in;
select 'student does not see saved-for-later work (0, f):', (select count(*) from assignments where title = 'Saved for later'), student_me()::text like '%Saved for later%';
select count(*) from course_sections;  -- error: permission denied
reset role; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
delete from course_sections;
select 'deleting a section keeps its assignments (1, 0):', count(*), count(section_id) from assignments where title = 'Saved for later';
-- Hall passes
reset role; reset request.jwt.claim.sub; set role anon;
select 'signed-out visitor gets nothing (t, t):', set_config('request.headers', '', false) is not null, student_hall_pass() is null;
select set_config('request.headers', json_build_object('x-student-token', student_sign_in('ABC234','Mateo', (select pin from pins where first_name='Mateo'))->>'token')::text, false) is not null as mateo_signed_in;
select 'no pass yet, feature on (t, t):', student_hall_pass()->>'on', student_hall_pass()->>'pass' is null;
select student_hall_request('The moon');  -- error: check constraint
select 'student asks (requested, Bathroom):', p->>'status', p->>'destination' from (select student_hall_request('Bathroom')->'pass' p) q;
select 'asking twice keeps the first (Bathroom):', student_hall_request('Water')->'pass'->>'destination';
select 'cannot sign back in before approval (requested):', student_hall_return()->'pass'->>'status';
select count(*) from hall_passes;  -- error: permission denied
select hall_pass_open();  -- error: permission denied
reset role; set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'someone else sees no passes (0, 0):', (select count(*) from hall_passes), jsonb_array_length(hall_pass_open()->'passes');
reset role; create temp table hp as select id from hall_passes; grant select on hp to anon, authenticated; set role authenticated;
select hall_pass_decide((select id from hp), 'approve');  -- error: already changed (not theirs)
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select 'teacher sees the request (1, Mateo):', jsonb_array_length(o), o->0->>'first_name' from (select hall_pass_open()->'passes' o) q;
update hall_passes set status = 'denied';  -- error: permission denied
select hall_pass_decide((select id from hp), 'approve');
select hall_pass_decide((select id from hp), 'deny');  -- error: already changed
reset role; update hall_passes set left_at = now() - interval '7 minutes', requested_at = now() - interval '8 minutes'; set role anon;
select 'student is out, cancel does nothing (out):', student_hall_cancel()->'pass'->>'status';
select 'student signs back in (returned):', student_hall_return()->'pass'->>'status';
reset role; set role authenticated;
select 'log has the time away (returned, student, 7):', status, returned_by, round(extract(epoch from returned_at - left_at) / 60) from hall_passes;
select hall_pass_decide((select id from hp), 'back');  -- error: already changed
reset role; set role anon;
select 'asks again (requested):', student_hall_request('Nurse')->'pass'->>'status';
reset role; update hall_passes set requested_at = now() - interval '61 minutes' where status = 'requested'; set role authenticated;
select 'unanswered request drops off after an hour (0):', jsonb_array_length(hall_pass_open()->'passes');
select 'and is logged as expired (1):', count(*) from hall_passes where status = 'expired';
reset role; insert into hall_passes (teacher_id, class_id, student_id, destination, status, requested_at, left_at) select teacher_id, class_id, student_id, 'Office', 'out', now() - interval '20 hours', now() - interval '20 hours' from hall_passes limit 1; set role anon;
select 'yesterday''s open pass does not block a new one (requested):', student_hall_request('Water')->'pass'->>'status';
reset role; set role authenticated;
select 'and is logged with no time (no_return, t):', status, returned_at is null from hall_passes where destination = 'Office';
select hall_pass_decide(id, 'approve') from hall_passes where status = 'requested';
select hall_pass_decide(id, 'back') from hall_passes where status = 'out';
select 'teacher marks a student back (teacher):', returned_by from hall_passes where destination = 'Water';
update hub_settings set hidden_tabs = array_append(hidden_tabs, 'hallpass') where teacher_id = auth.uid();
reset role; set role anon;
select 'turned off in My tabs (false):', student_hall_pass()->>'on';
select student_hall_request('Bathroom');  -- error: teacher isn't using hall passes
reset role; set role authenticated;
update hub_settings set hidden_tabs = array_remove(hidden_tabs, 'hallpass') where teacher_id = auth.uid();
-- Assignment files and turning work in
reset role; create temp table af as select a.id, a.class_id from assignments a join classes c on c.id = a.class_id where c.join_code = 'ABC234' and a.published order by a.created_at limit 1; grant select on af to anon, authenticated;
delete from submissions where assignment_id = (select id from af); set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
update assignments set description = 'Read page 4', due_at = now() + interval '1 day', file = '{"id":"tmpl-000001","name":"Worksheet","url":"https://docs.google.com/document/d/tmpl-000001/edit","mode":"copy"}' where id = (select id from af);
update assignments set file = '{"id":"tmpl-000001","name":"x","url":"javascript:alert(1)","mode":"copy"}' where id = (select id from af);  -- error: check constraint
insert into assignment_copies (assignment_id, student_id, file_id, url) select (select id from af), s.id, 'copy-' || left(s.id::text, 8), 'https://docs.google.com/document/d/copy-' || s.first_name || '/edit' from students s join enrollments e on e.student_id = s.id where e.class_id = (select class_id from af);
select 'teacher sees every copy (t):', count(*) = (select count(*) from enrollments where class_id = (select class_id from af)) from assignment_copies;
delete from assignment_copies;  -- error: permission denied
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'someone else sees no copies (0):', count(*) from assignment_copies;
insert into assignment_copies select (select id from af), (select id from students limit 1), 'copy-9999999', 'https://docs.google.com/x';  -- error: row-level security
reset role; reset request.jwt.claim.sub; set role anon;
select 'signed out: nothing (t):', set_config('request.headers', '', false) is not null and student_work() is null and student_turn_in((select id from af)) is null;
select set_config('request.headers', json_build_object('x-student-token', student_sign_in('ABC234','Mateo', (select pin from pins where first_name='Mateo'))->>'token')::text, false) is not null as mateo_signed_in;
select count(*) from assignment_copies;  -- error: permission denied
select 'student gets directions and only their own copy (Read page 4, copy-Mateo):', w->>'directions', w->'file'->>'url' from (select student_work()->(select id::text from af) w) q;
select 'no template or classmate links (f, f):', student_work()::text like '%tmpl-000001%', student_work()::text like '%copy-Ava%';
select 'turned in (submitted):', student_turn_in((select id from af), 'My answer');
select 'and the hub shows it (submitted, My answer):', (select x->>'status' from jsonb_array_elements(student_me()->'work') x where x->>'id' = (select id::text from af)), student_work()->(select id::text from af)->>'body';
select 'taken back (t, f):', student_take_back((select id from af)), student_take_back((select id from af));
select student_turn_in((select id from assignments where title = 'Saved for later'));  -- error: not in this class / taken down
reset role; update assignments set due_at = now() - interval '1 day' where id = (select id from af); set role anon;
select 'after the due date (late):', student_turn_in((select id from af));
reset role; update submissions set status = 'graded', score = 5, graded_at = now() where assignment_id = (select id from af); set role anon;
select student_turn_in((select id from af));  -- error: already graded
select 'graded work stays (f):', student_take_back((select id from af));
-- Student covers (Mateo is still signed in)
select 'no cover, then one is saved (t, t):', student_cover() is null, student_set_cover('data:image/jpeg;base64,AAAA');
select 'and read back (data:image/jpeg;base64,AAAA):', student_cover();
select student_set_cover('data:image/svg+xml;base64,AAAA');  -- error: check constraint
select student_set_cover('https://example.com/x.jpg');  -- error: check constraint
select count(*) from student_covers;  -- error: permission denied
-- Hub colors
select 'colors are saved (t):', student_set_colors('{"side": "#1b2a5c", "bg": "#ddf7e4"}');
select 'and read back (#1b2a5c, #ddf7e4):', student_colors() ->> 'side', student_colors() ->> 'bg';
select student_set_colors('{"top": "red;}"}');  -- error: check constraint
select student_set_colors('{"other": "#ffffff"}');  -- error: check constraint
-- Profile photos
select 'photo waits for the teacher (t, waiting only):', student_set_photo('data:image/jpeg;base64,AAAA');
select student_photo();
select student_set_photo('https://example.com/x.jpg');  -- error: check constraint
select review_student_photo(gen_random_uuid(), now(), true);  -- error: permission denied
select 'signed out (f, t):', set_config('request.headers', '{}', false) is null or student_set_cover('preset:1'), student_cover() is null;
reset role; set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'someone else sees no covers (0):', count(*) from student_covers;
reset role; create temp table ph as select student_id, updated_at from student_photos; grant select on ph to authenticated; set role authenticated;
select 'or photos, and can''t approve one (0, f):', (select count(*) from student_photos), (select review_student_photo(student_id, updated_at, true) from ph);
select 'or set one (f):', teacher_set_student_photo(student_id, 'data:image/jpeg;base64,BBBB') from ph;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
update student_photos set approved = pending;  -- error: permission denied
select 'an old look approves nothing (f):', review_student_photo(student_id, updated_at - interval '1 second', true) from ph;
select 'their teacher approves it (t, then approved, nothing waiting):', review_student_photo(student_id, updated_at, true) from ph;
select approved, pending, declined from student_photos;
select 'and can change it (t, BBBB):', teacher_set_student_photo(student_id, 'data:image/jpeg;base64,BBBB') from ph;
select approved from student_photos;
select 'and can remove it (1):', count(*) from (select 1 from student_photos) x; delete from student_photos;
with d as (delete from student_covers returning 1) select 'their teacher can remove it (1):', count(*) from d;
-- View as Student
reset role; create temp table va as select e.student_id, e.class_id from enrollments e join students s on s.id = e.student_id join classes c on c.id = e.class_id where s.first_name = 'Mateo' and c.join_code = 'ABC234'; grant select on va to authenticated, anon;
create temp table sess as select count(*) n from student_sessions; grant select on sess to authenticated; set role authenticated;
select 'teacher views as Mateo (Mateo, t, t):', v->'me'->'student'->>'first_name', jsonb_typeof(v->'me'->'work') = 'array', v->'hall'->>'on' is not null from (select view_as_student(student_id, class_id) v from va) q;
select 'no way to act as the student after (t):', current_student_id() is null;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'someone else''s student (t):', view_as_student(student_id, class_id) is null from va;
reset role; select 'and no session is left behind (t):', (select count(*) from student_sessions) = n from sess;
set role anon; select view_as_student(student_id, class_id) from va;  -- error: permission denied
-- Rubrics: a teacher renames a category, adds one, and moves work out of one before deleting it (saveRubrics in cb.js)
reset role; reset request.jwt.claim.sub; select set_config('request.headers', '', false) is not null; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
create temp table rb as select g.id, g.class_id, g.name from grade_categories g join classes c on c.id = g.class_id where c.join_code = 'ABC234';
grant select on rb to anon;
select 'work in the first category before (t):', count(*) > 0 from assignments where category_id = (select id from rb order by name limit 1);
insert into grade_categories (id, class_id, name, weight, sort_order) select id, class_id, name || ' renamed', 40, 0 from rb on conflict (id) do update set name = excluded.name, weight = excluded.weight, sort_order = excluded.sort_order;
insert into grade_categories (id, class_id, name, weight, sort_order) select '99999999-0000-0000-0000-000000000001', class_id, 'Labs', 60, 1 from rb limit 1;
update assignments set category_id = '99999999-0000-0000-0000-000000000001' where category_id in (select id from rb);
delete from grade_categories where id in (select id from rb);
select 'one category left, holding the work (1, t):', (select count(*) from grade_categories where class_id = (select class_id from rb limit 1)), count(*) > 0 from assignments where category_id = '99999999-0000-0000-0000-000000000001';
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
update grade_categories set weight = 1 where name = 'Labs';
insert into grade_categories (class_id, name) select class_id, 'Not mine' from rb limit 1;  -- error: row-level security
reset role; reset request.jwt.claim.sub; set role anon;
select set_config('request.headers', json_build_object('x-student-token', student_sign_in('ABC234','Mateo', (select pin from pins where first_name='Mateo'))->>'token')::text, false) is not null as mateo_signed_in;
select 'student sees the new name and percentage, unchanged by the other teacher (Labs, 60):', w->>'category', w->>'weight' from jsonb_array_elements(student_me()->'work') w where w->>'title' = 'Poster';
-- Star ratings: the class's own teacher only, 0 to 5
reset role; reset request.jwt.claim.sub; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into skill_ratings (class_id, title, stars) select class_id, 'Fractions', 0 from va;
insert into skill_ratings (class_id, student_id, title, stars) select class_id, student_id, 'Decimals', 5 from va;
insert into skill_ratings (class_id, title, stars) select class_id, 'Too many', 6 from va;  -- error: check constraint
select 'teacher sees both ratings (2):', count(*) from skill_ratings;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'another teacher sees none (0):', count(*) from skill_ratings;
insert into skill_ratings (class_id, title, stars) select class_id, 'Not mine', 1 from va;  -- error: row-level security
reset role; reset request.jwt.claim.sub; set role anon;
select count(*) from skill_ratings;  -- error: permission denied
-- Chalk Check reports
reset role; reset request.jwt.claim.sub; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select 'a check starts once a minute (ok, wait):', start_class_check(class_id), start_class_check(class_id) from va;
select count(*) from class_check_runs;  -- error: permission denied
insert into class_checks (class_id, report) select class_id, '{"summary": "ok"}' from va;
select 'its teacher sees the report (1):', count(*) from class_checks;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'another teacher can''t start one or see it (missing, 0):', start_class_check(class_id), (select count(*) from class_checks) from va;
insert into class_checks (class_id, report) select class_id, '{}' from va;  -- error: row-level security
reset role; reset request.jwt.claim.sub; set role anon;
select start_class_check(class_id) from va;  -- error: permission denied
reset role; delete from students where id = (select student_id from va);
select 'deleting a student deletes the report (0):', count(*) from class_checks;
