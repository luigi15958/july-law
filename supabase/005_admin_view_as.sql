-- =====================================================================
-- חוק יולי · מנהל.ת מערכת יכול.ה תמיד "להיכנס בתור" כל אדם (גם בלי מצב בדיקה)
-- כל פעולה שנעשית כך נרשמת ביומן גם על שם מנהל.ת המערכת האמיתי.ת.
-- להריץ פעם אחת ב-SQL Editor של Supabase.
-- =====================================================================
create or replace function me() returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select a.person_id from acting_as a
       join people r on r.user_id = a.user_id and r.role = 'sysadmin' and r.active
      where a.user_id = auth.uid()),
    real_person())
$$;

create or replace function set_acting_as(p_person uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from people where user_id = auth.uid() and role = 'sysadmin' and active) then
    raise exception 'רק מנהל.ת מערכת';
  end if;
  if p_person is null then
    delete from acting_as where user_id = auth.uid();
  else
    insert into acting_as(user_id, person_id) values (auth.uid(), p_person)
      on conflict (user_id) do update set person_id = excluded.person_id;
  end if;
end $$;

create or replace function test_people() returns table(id uuid, full_name text, role app_role)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.role from people p
   where p.active
     and exists(select 1 from people r where r.user_id = auth.uid() and r.role = 'sysadmin' and r.active)
   order by p.role, p.full_name
$$;
