-- Scenario tests for the July-law schema. Run by tests/run.sh on a local Postgres with Supabase stubs.
\set ON_ERROR_STOP on
create function must_fail(q text) returns text language plpgsql as $$
begin
  begin execute q; exception when others then return 'OK blocked: ' || sqlerrm; end;
  raise exception 'EXPECTED FAILURE but succeeded: %', q;
end $$;
grant execute on function must_fail(text) to anon, authenticated;
create function as_person(n text) returns void language plpgsql as $$
declare u uuid; pid uuid;
begin
  select id, user_id into pid, u from people where full_name = n;
  if pid is null then raise exception 'no person %', n; end if;
  if u is null then u := gen_random_uuid(); insert into auth.users values (u, n || '@test'); update people set user_id = u where id = pid; end if;
  perform set_config('test.uid', u::text, false); perform set_config('test.email', n || '@test', false);
end $$;

-- bootstrap a sysadmin by email, then link_me
insert into people(full_name, email, role) values ('מנהל בדיקה', 'admin@test.org', 'sysadmin');
insert into auth.users values ('11111111-1111-1111-1111-111111111111', 'admin@test.org');
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false), set_config('test.email', 'admin@test.org', false) \gset
set role authenticated;
select link_me() ->> 'me' is not null as sysadmin_linked;
reset role;

\echo '--- 1. student: open and fill a request'
select as_person('ליה מ.'); set role authenticated;
select (create_permit()).status as created;
select must_fail($$select create_permit()$$) as second_request;
update permits set plan = 'אימון טניס', days = '{"1":"12:40","2":"13:20"}', agree = true,
  photo_path = me()::text || '/a.jpg' where student_id = me();
select must_fail($$select change_status((select id from permits where student_id = me()), 'pending_mentor')$$) as tuesday_rejected;
update permits set days = '{"1":"12:40","4":"13:20"}' where student_id = me();
select must_fail($$update permits set status = 'active' where student_id = me()$$) as cannot_set_status;
select must_fail($$select change_status((select id from permits where student_id = me()), 'active')$$) as cannot_skip;
select (change_status((select id from permits where student_id = me()), 'pending_mentor')).status;
select count(*) as other_permits_visible from permits where student_id <> me();
select count(*) as people_visible from people;
select must_fail($$insert into storage.objects(bucket_id, name) values ('photos', gen_random_uuid()::text || '/x.jpg')$$) as photo_other_folder;
insert into storage.objects(bucket_id, name) values ('photos', me()::text || '/b.jpg');
reset role;

\echo '--- 2. a different mentor cannot approve; the right mentor can'
select set_config('july.p', (select p.id::text from permits p join people s on s.id = p.student_id where s.full_name = 'ליה מ.'), false);
select as_person((select full_name from people where role = 'mentor' and id <> (select mentor_id from people where full_name = 'ליה מ.') limit 1)); set role authenticated;
select must_fail($$select change_status(current_setting('july.p')::uuid, 'pending_parent')$$) as wrong_mentor;
reset role;
select as_person((select m.full_name from people s join people m on m.id = s.mentor_id where s.full_name = 'ליה מ.')); set role authenticated;
select must_fail($$select change_status(current_setting('july.p')::uuid, 'pending_parent')$$) as checks_required;
select (set_checks(current_setting('july.p')::uuid, '[true,true,true,true,true]')).status;
select (change_status(current_setting('july.p')::uuid, 'pending_parent')).status;
select set_config('july.tok', (select token from create_parent_link(current_setting('july.p')::uuid,
  (select parent_id from guardians g join people s on s.id = g.student_id where s.full_name = 'ליה מ.' limit 1))), false) is not null as link_made;
select count(*) > 0 as mentor_sees_parent_phone from people where role = 'parent' and phone is not null;
reset role;

\echo '--- 3. parent via link (anon)'
set role anon;
select parent_view(current_setting('july.tok')) ->> 'ok' as link_ok, parent_view(current_setting('july.tok')) ->> 'student' as student;
select must_fail($$select * from permits$$) as anon_no_tables;
select parent_decide(current_setting('july.tok'), true) ->> 'status' as parent_decided;
select must_fail($$select parent_decide(current_setting('july.tok'), true)$$) as link_single_use;
reset role;

\echo '--- 4. admin approves, gate sees it, revoke is immediate'
select as_person('שרון ט. (דמה)'); set role authenticated;
select (change_status(current_setting('july.p')::uuid, 'active')).status;
reset role;
select as_person('עמדת השער (דמה)'); set role authenticated;
select full_name, ok, why from gate_now();
select full_name, ok, why from gate_now('מאיה');
select full_name, ok, why from gate_now('שירה');
select count(*) as gate_rows_in_permits from permits;
reset role;
select as_person('שרון ט. (דמה)'); set role authenticated;
select must_fail($$select change_status(current_setting('july.p')::uuid, 'revoked', '')$$) as reason_required;
select (change_status(current_setting('july.p')::uuid, 'revoked', 'בדיקה')).status;
reset role;
select as_person('עמדת השער (דמה)'); set role authenticated;
select full_name, ok, why from gate_now('ליה');
reset role;

\echo '--- 5. eligibility, log immutability, year end'
select as_person('רועי ק.'); set role authenticated;
select must_fail($$select create_permit()$$) as grade_10_blocked;
reset role;
select must_fail($$delete from audit_log$$) as log_delete_blocked;
select must_fail($$update audit_log set reason = 'x'$$) as log_update_blocked;
select from_status, to_status, actor_name, actor_role, reason from audit_log a join people s on s.id = a.student_id where s.full_name = 'ליה מ.' order by a.id;
update settings set sim_now = '2027-06-21 10:00+03';
select expire_due() as expired_now;
select status, count(*) from permits group by 1 order by 1;

\echo '--- 6. test mode: sysadmin acts as a student'
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);
set role authenticated;
select set_acting_as((select id from people where full_name = 'נועה ב.'));
select whoami() -> 'me' ->> 'full_name' as acting_as, whoami() -> 'real' ->> 'full_name' as real;
select set_acting_as(null);
select my_role();
reset role;
\echo 'ALL TESTS DONE'
