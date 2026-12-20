-- =====================================================================
-- חוק יולי · ייבוא משתמשים מגיליון (צוות, לומדים, הורים)
-- להריץ פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.
-- =====================================================================
create or replace function norm_phone(p text) returns text language sql immutable as $$
  select case when d = '' then null
              when d like '972%' then '0' || substr(d, 4)
              else d end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- p_rows: [{row, name, email, role, grade, mentor, parents:[{name, phone}]}]
create or replace function import_people(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; par jsonb; pass int;
  v_role app_role; v_email text; v_name text; v_id uuid; v_m uuid; v_pid uuid; v_phone text; v_pname text;
  added int := 0; updated int := 0; p_added int := 0; linked int := 0;
  errs jsonb := '[]'; warns jsonb := '[]';
begin
  if my_role() is distinct from 'sysadmin' then raise exception 'רק מנהל.ת מערכת יכול.ה לייבא משתמשים'; end if;
  -- סבב 1: צוות (כדי שהחונכים יהיו קיימים), סבב 2: לומדים והורים
  for pass in 1..2 loop
    for r in select * from jsonb_array_elements(p_rows) loop
      continue when (pass = 1) = (r->>'role' = 'student');
      begin
        v_name := nullif(trim(r->>'name'), '');
        v_email := nullif(lower(trim(r->>'email')), '');
        v_role := (r->>'role')::app_role;
        if v_name is null then raise exception 'חסר שם'; end if;
        if v_email is null then raise exception 'חסר מייל (צריך אותו כדי להתחבר)'; end if;
        if v_role in ('parent','sysadmin') then raise exception 'תפקיד לא נתמך בייבוא'; end if;

        select id into v_id from people where lower(email) = v_email;
        if v_id is null then
          insert into people(full_name, email, role) values (v_name, v_email, v_role) returning id into v_id;
          added := added + 1;
        else
          if (select role from people where id = v_id) = 'sysadmin' then raise exception 'זה חשבון מנהל.ת מערכת, לא שיניתי אותו'; end if;
          update people set full_name = v_name, role = v_role, active = true where id = v_id;
          updated := updated + 1;
        end if;

        if v_role = 'student' then
          v_m := null;
          if nullif(trim(r->>'mentor'), '') is not null then
            select id into v_m from people
             where (lower(email) = lower(trim(r->>'mentor')) or full_name = trim(r->>'mentor'))
               and role in ('mentor','admin') limit 1;
            if v_m is null then
              warns := warns || jsonb_build_object('row', r->'row', 'msg', 'החונך.ת "' || (r->>'mentor') || '" לא נמצא.ה ברשימה');
            end if;
          end if;
          update people set grade = nullif(trim(r->>'grade'), ''), mentor_id = coalesce(v_m, mentor_id) where id = v_id;

          for par in select * from jsonb_array_elements(coalesce(r->'parents', '[]')) loop
            v_pname := nullif(trim(par->>'name'), '');
            v_phone := norm_phone(par->>'phone');
            continue when v_pname is null and v_phone is null;
            v_pid := null;
            if v_phone is not null then
              select id into v_pid from people where role = 'parent' and norm_phone(phone) = v_phone limit 1;
            end if;
            if v_pid is null and v_pname is not null then
              select p.id into v_pid from people p join guardians g on g.parent_id = p.id
               where g.student_id = v_id and p.full_name = v_pname limit 1;
            end if;
            if v_pid is null then
              insert into people(full_name, role, phone) values (coalesce(v_pname, 'הורה'), 'parent', v_phone) returning id into v_pid;
              p_added := p_added + 1;
            else
              update people set full_name = coalesce(v_pname, full_name), phone = coalesce(v_phone, phone), active = true where id = v_pid;
            end if;
            insert into guardians values (v_id, v_pid) on conflict do nothing;
            if found then linked := linked + 1; end if;
            if v_phone is null then
              warns := warns || jsonb_build_object('row', r->'row', 'msg', 'להורה ' || coalesce(v_pname, '') || ' אין טלפון, אי אפשר יהיה לשלוח לו.ה וואטסאפ');
            end if;
          end loop;
        end if;
      exception when others then
        errs := errs || jsonb_build_object('row', r->'row', 'msg', sqlerrm);
      end;
    end loop;
  end loop;
  return jsonb_build_object('added', added, 'updated', updated, 'parents_added', p_added, 'linked', linked, 'errors', errs, 'warnings', warns);
end $$;

revoke execute on function import_people(jsonb), norm_phone(text) from public, anon;
grant execute on function import_people(jsonb) to authenticated;
