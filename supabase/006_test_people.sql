-- =====================================================================
-- חוק יולי · "אנשי בדיקה" למנהל.ת מערכת
-- יוצר לומד.ת, חונך.ת, הורה, הנהלה ושער לבדיקה (השם מסתיים ב"(בדיקה)"),
-- כדי לעבור על כל התהליך בלי לגעת באנשים אמיתיים. ומוחק אותם עם כל מה שנוצר להם.
-- להריץ פעם אחת ב-SQL Editor של Supabase.
-- =====================================================================
create or replace function is_real_sysadmin() returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from people where user_id = auth.uid() and role = 'sysadmin' and active)
$$;

create or replace function create_test_people() returns void language plpgsql security definer set search_path = public as $$
declare m uuid; s uuid; par uuid;
begin
  if not is_real_sysadmin() then raise exception 'רק מנהל.ת מערכת'; end if;
  if exists(select 1 from people where full_name like '%(בדיקה)') then return; end if;
  insert into people(full_name, role) values ('חונך.ת (בדיקה)', 'mentor') returning id into m;
  insert into people(full_name, role, grade, mentor_id) values ('לומד.ת (בדיקה)', 'student', 'ח׳', m) returning id into s;
  insert into people(full_name, role, phone) values ('הורה (בדיקה)', 'parent', null) returning id into par;
  insert into guardians values (s, par);
  insert into people(full_name, role) values ('הנהלה (בדיקה)', 'admin'), ('שער (בדיקה)', 'gate');
end $$;

create or replace function delete_test_people() returns void language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  if not is_real_sysadmin() then raise exception 'רק מנהל.ת מערכת'; end if;
  select array_agg(id) into ids from people where full_name like '%(בדיקה)';
  if ids is null then return; end if;
  delete from acting_as where person_id = any(ids);
  alter table audit_log disable trigger audit_immutable;
  delete from audit_log where student_id = any(ids);
  update audit_log set actor_id = null where actor_id = any(ids);
  alter table audit_log enable trigger audit_immutable;
  delete from parent_links where permit_id in (select id from permits where student_id = any(ids)) or parent_id = any(ids);
  update parent_links set created_by = null where created_by = any(ids);
  delete from permits where student_id = any(ids);
  update people set mentor_id = null where mentor_id = any(ids);
  delete from people where id = any(ids);
end $$;

-- מנהל.ת מערכת שנכנס.ה בתור הורה יכול.ה לפתוח את דף האישור של ההורה
create or replace function test_parent_link(p_permit uuid, p_parent uuid)
returns table(token text, expires_at timestamptz) language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare st settings; p permits;
begin
  if not is_real_sysadmin() then raise exception 'רק מנהל.ת מערכת'; end if;
  if not exists(select 1 from permits where id = p_permit and status = 'pending_parent') then raise exception 'הבקשה לא ממתינה להורה'; end if;
  if not exists(select 1 from permits pm join guardians g on g.student_id = pm.student_id where pm.id = p_permit and g.parent_id = p_parent) then raise exception 'זה לא ההורה של הלומד.ת'; end if;
  select * into st from settings where id = 1;
  select * into p from permits where id = p_permit;
  update parent_links l set used_at = now() where l.permit_id = p.id and l.parent_id = p_parent and l.used_at is null;
  return query
    insert into parent_links(permit_id, parent_id, created_by, expires_at)
    values (p.id, p_parent, real_person(), least(now() + make_interval(days => st.link_days), end_of(p.expires)))
    returning parent_links.token, parent_links.expires_at;
end $$;

revoke execute on function is_real_sysadmin(), create_test_people(), delete_test_people(), test_parent_link(uuid, uuid) from public, anon;
grant execute on function create_test_people(), delete_test_people(), test_parent_link(uuid, uuid) to authenticated;

-- מסך ההורה: הילדים שלי ומצב הבקשה שלהם
create or replace function parent_home() returns table(student_id uuid, student_name text, grade text, permit_id uuid, status permit_status)
language sql stable security definer set search_path = public as $$
  select s.id, s.full_name, s.grade, p.id, p.status
    from guardians g join people s on s.id = g.student_id
    left join lateral (select * from permits x where x.student_id = s.id order by x.created_at desc limit 1) p on true
   where g.parent_id = me() and my_role() = 'parent'
   order by s.full_name
$$;
revoke execute on function parent_home() from public, anon;
grant execute on function parent_home() to authenticated;
