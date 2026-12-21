-- Edge-case tests. Run by tests/run.sh on a fresh database (schema + all migrations, no demo data).
\set ON_ERROR_STOP on
create or replace function must_fail(q text) returns text language plpgsql as $$
begin
  begin execute q; exception when others then return 'OK blocked: ' || sqlerrm; end;
  raise exception 'EXPECTED FAILURE but succeeded: %', q;
end $$;
grant execute on function must_fail(text) to anon, authenticated;
create or replace function as_person(n text) returns void language plpgsql as $$
declare u uuid; pid uuid;
begin
  select id, user_id into pid, u from people where full_name = n;
  if pid is null then raise exception 'no person %', n; end if;
  if u is null then u := gen_random_uuid(); insert into auth.users values (u, n || '@edge'); update people set user_id = u where id = pid; end if;
  perform set_config('test.uid', u::text, false); perform set_config('test.email', n || '@edge', false);
end $$;
create or replace function sim(t text) returns void language sql as $$ update settings set test_mode = true, sim_now = t::timestamptz where id = 1 $$;
-- full flow helper (runs as postgres, impersonating each role)
create or replace function to_active(n text) returns uuid language plpgsql as $$
declare pid uuid; tok text;
begin
  perform as_person(n); set local role authenticated;
  pid := (create_permit()).id;
  update permits set plan = 'x', days = '{"1":"12:40","4":"13:20"}', agree = true, photo_path = (select id from people where full_name = n)::text || '/p.jpg' where id = pid;
  perform change_status(pid, 'pending_mentor');
  reset role; perform as_person((select m.full_name from people m join people s on s.mentor_id = m.id where s.full_name = n)); set local role authenticated;
  perform set_checks(pid, '[true,true,true,true,true]'); perform change_status(pid, 'pending_parent');
  select token into tok from create_parent_link(pid, (select parent_id from guardians g join people s on s.id = g.student_id where s.full_name = n limit 1));
  reset role; set local role anon; perform parent_decide(tok, true, '');
  reset role; perform as_person('מנהלת'); set local role authenticated; perform change_status(pid, 'active');
  reset role; return pid;
end $$;

insert into people(full_name, email, role) values ('מנהל מערכת', 'sys@edge', 'sysadmin'), ('חונכת', 'mentor@edge', 'mentor'), ('חונך שני', 'mentor2@edge', 'mentor'),
  ('מנהלת', 'admin@edge', 'admin'), ('שער', 'gate@edge', 'gate');
insert into people(full_name, email, role, grade, mentor_id)
  select n, e, 'student', g, (select id from people where full_name = 'חונכת') from (values ('דן','dan@edge','ח׳'),('גל','gal@edge','ט׳'),('רוני','roni@edge','ז׳'),('עדי','adi@edge','ח׳'),('ים','yam@edge','ט׳')) v(n,e,g);
insert into people(full_name, role, phone) select 'הורה של ' || full_name, 'parent', '050' || (1000000 + row_number() over ())::text from people where role = 'student';
insert into guardians select s.id, p.id from people s join people p on p.full_name = 'הורה של ' || s.full_name;
select sim('2026-12-21 12:00+02');   -- Monday noon

\echo '--- 1. submit validation'
select as_person('דן'); set role authenticated;
select (create_permit()).status;
update permits set plan = 'x', agree = true, photo_path = (select id from people where full_name = 'דן')::text || '/p.jpg', days = '{"1":"12:00"}' where student_id = (select id from people where full_name = 'דן');
select must_fail($$select change_status((select id from permits limit 1), 'pending_mentor')$$) as bad_time;
update permits set days = '{}' where true;
select must_fail($$select change_status((select id from permits limit 1), 'pending_mentor')$$) as no_days;
update permits set days = '{"5":"12:40"}' where true;
select must_fail($$select change_status((select id from permits limit 1), 'pending_mentor')$$) as friday;
update permits set days = '{"1":"12:40"}', plan = '   ' where true;
select must_fail($$select change_status((select id from permits limit 1), 'pending_mentor')$$) as blank_plan;
select must_fail($$update permits set plan = repeat('א', 5000) where true$$) as huge_plan;
select must_fail($$update permits set status = 'active' where true$$) as student_sets_status;
reset role;

\echo '--- 2. gate times at the edges'
select to_active('גל') is not null as gal_active;
select as_person('שער'); set role authenticated;
reset role; select sim('2026-12-21 12:39+02'); set role authenticated;
select ok, why from gate_find('גל');
reset role; select sim('2026-12-21 12:40+02'); set role authenticated;
select ok, why from gate_find('גל');
reset role; select sim('2026-12-22 13:30+02'); set role authenticated;   -- Tuesday
select ok, why from gate_find('גל');
reset role; select sim('2026-12-25 12:00+02'); set role authenticated;   -- Friday
select ok, why from gate_find('גל');
reset role; select sim('2026-12-24 13:00+02'); set role authenticated;   -- Thursday, exit only from 13:20
select ok, why from gate_find('גל');
select must_fail($$select gate_log_exit((select permit_id from gate_find('גל')))$$) as exit_too_early;
reset role; select sim('2026-12-21 13:00+02');

\echo '--- 3. expired and revoked parent links'
select as_person('רוני'); set role authenticated;
select (create_permit()).status;
update permits set plan = 'x', agree = true, days = '{"0":"13:20"}', photo_path = (select id from people where full_name = 'רוני')::text || '/p.jpg' where true;
select change_status((select id from permits where status = 'draft'), 'pending_mentor') is not null;
reset role; select as_person('חונכת'); set role authenticated;
select set_checks(p.id, '[true,true,true,true,true]') is not null, change_status(p.id, 'pending_parent') is not null from permits p join people s on s.id = p.student_id where s.full_name = 'רוני';
create temp table tok as select token from create_parent_link((select p.id from permits p join people s on s.id = p.student_id where s.full_name = 'רוני'), (select id from people where full_name = 'הורה של רוני'));
grant select on tok to anon;
reset role;
update parent_links set expires_at = now() - interval '1 minute' where token = (select token from tok);
set role anon;
select (parent_view((select token from tok)) ->> 'ok') as expired_view_ok, parent_view((select token from tok)) ->> 'why' as why;
select must_fail($$select parent_decide((select token from tok), true, '')$$) as expired_decide;
reset role; select as_person('חונכת'); set role authenticated;
create temp table tok2 as select token from create_parent_link((select p.id from permits p join people s on s.id = p.student_id where s.full_name = 'רוני'), (select id from people where full_name = 'הורה של רוני'));
grant select on tok2 to anon;
reset role; select as_person('מנהלת'); set role authenticated;
select change_status((select p.id from permits p join people s on s.id = p.student_id where s.full_name = 'רוני'), 'revoked', 'הפרת כללים') is not null as revoked;
reset role; set role anon;
select must_fail($$select parent_decide((select token from tok2), true, '')$$) as link_after_revoke;
select must_fail($$select parent_decide((select token from tok2), false, '')$$) as decline_needs_reason;
reset role; select as_person('רוני'); set role authenticated;
select must_fail($$select create_permit()$$) as no_new_request_after_revoke;
reset role;

\echo '--- 4. mentor changed mid-way'
select as_person('עדי'); set role authenticated;
select (create_permit()).status;
update permits set plan = 'x', agree = true, days = '{"3":"12:40"}', photo_path = (select id from people where full_name = 'עדי')::text || '/p.jpg' where true;
select change_status((select id from permits where status = 'draft'), 'pending_mentor') is not null;
reset role;
update people set mentor_id = (select id from people where full_name = 'חונך שני') where full_name = 'עדי';
select as_person('חונכת'); set role authenticated;
select must_fail($$select set_checks((select p.id from permits p join people s on s.id = p.student_id where s.full_name = 'עדי'), '[true,true,true,true,true]')$$) as old_mentor;
select count(*) as old_mentor_sees from permits p join people s on s.id = p.student_id where s.full_name = 'עדי';
reset role; select as_person('חונך שני'); set role authenticated;
select set_checks(p.id, '[true,true,true,true,true]') is not null as new_mentor_ok from permits p join people s on s.id = p.student_id where s.full_name = 'עדי';
reset role;

\echo '--- 5. inactive student, old barcode, year end'
select to_active('ים') is not null as yam_active;
create temp table yamcode as select permit_number(p.id) c, p.id from permits p join people s on s.id = p.student_id where s.full_name = 'ים';
grant select on yamcode to authenticated;
update people set active = false where full_name = 'ים';
select as_person('שער'); set role authenticated;
select ok, why from gate_scan((select c from yamcode));
reset role; update people set active = true where full_name = 'ים';
select sim('2027-06-21 08:00+03');      -- after year end
select as_person('שער'); set role authenticated;
select ok, why from gate_scan((select c from yamcode));
reset role;
select status from permits where id = (select id from yamcode);
-- next year: new request, old barcode says "old"
update settings set year_end = '2028-06-20';
select sim('2027-09-05 10:00+03');
select as_person('ים'); set role authenticated;
select (create_permit()).status as new_year_request;
reset role; select as_person('שער'); set role authenticated;
select ok, why from gate_scan((select c from yamcode));
select count(*) as unknown_code from gate_scan('12345');
reset role;

\echo '--- 6. sysadmin acting as someone is recorded'
select as_person('מנהל מערכת'); set role authenticated;
select set_acting_as((select id from people where full_name = 'דן'));
select (whoami() -> 'me' ->> 'full_name') as acting;
select (create_permit()).status as new_request_as_dan;
update permits set days = '{"1":"12:40"}', plan = 'x', agree = true, photo_path = (select id from people where full_name = 'דן')::text || '/p.jpg' where status = 'draft';
select change_status((select id from permits where status = 'draft'), 'pending_mentor') is not null as submitted_as_dan;
reset role;
select actor_name, real_user from audit_log where to_status = 'pending_mentor' and actor_name = 'דן' order by id desc limit 1;
select as_person('מנהל מערכת'); set role authenticated; select set_acting_as(null); reset role;

\echo '--- 7. import edge cases'
select as_person('מנהל מערכת'); set role authenticated;
select import_people('[{"row":2,"name":"זר","email":"SYS@edge","role":"mentor"},
  {"row":3,"name":"דן כהן","email":"dan@edge","role":"student","grade":"ח׳","mentor":"nobody@edge","parents":[{"name":"הורה של דן","phone":"+972-50-1000001"}]},
  {"row":4,"name":"חדש","email":"new@edge","role":"student","grade":"ז׳","mentor":"mentor@edge","parents":[{"name":"","phone":""}]}]') -> 'errors' as errors,
  (select count(*) from people where email ilike 'dan@edge') as dan_rows;
reset role;
select role from people where email = 'sys@edge';
select full_name, mentor_id is not null as kept_mentor from people where email = 'dan@edge';

\echo '--- 8. deleting test people that already exited the gate'
select as_person('מנהל מערכת'); set role authenticated; select create_test_people(); reset role;
select sim('2026-12-21 13:30+02');
select to_active('לומד.ת (בדיקה)') is not null;
select as_person('שער'); set role authenticated;
select gate_log_exit((select permit_id from gate_find('לומד.ת (בדיקה)'))) is not null as logged;
reset role; select as_person('מנהל מערכת'); set role authenticated; select delete_test_people(); reset role;
select count(*) as test_people_left from people where full_name like '%(בדיקה)';
\echo 'EDGE TESTS DONE'
