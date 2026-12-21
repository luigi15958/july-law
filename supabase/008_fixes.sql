-- =====================================================================
-- חוק יולי · תיקונים אחרי בדיקת עומס ותרחישי קצה
-- להריץ פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.
-- =====================================================================

-- 1. רשימת "רשאים לצאת עכשיו" בשער נעצרה ב-50 לומדים. עכשיו מוצגים כולם.
create or replace function gate_now(p_q text default null)
returns table(student_id uuid, full_name text, grade text, photo_path text, ok boolean, why text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare t timestamp; d int; hm text; st settings;
begin
  if my_role() not in ('gate','admin','sysadmin') then raise exception 'אין לך הרשאה למסך השער'; end if;
  perform expire_due();
  select * into st from settings where id = 1;
  t := app_now() at time zone 'Asia/Jerusalem';
  d := extract(dow from t)::int;
  hm := to_char(t, 'HH24:MI');
  return query
  with x as (
    select s.id, s.full_name, s.grade, p.photo_path, p.status, p.days ->> d::text as lv, p.expires
    from people s
    left join lateral (select * from permits q where q.student_id = s.id order by q.created_at desc limit 1) p on true
    where s.role = 'student' and s.active
      and (p_q is null or s.full_name ilike '%' || p_q || '%')
  ), y as (
    select x.*, (x.status = 'active' and d = any(st.exit_days) and x.lv is not null and hm >= x.lv) as allowed from x
  )
  select y.id, y.full_name, y.grade, y.photo_path, y.allowed,
    case
      when y.allowed then 'יציאה מ-' || y.lv
      when y.status is null or y.status in ('draft','pending_mentor','pending_parent','pending_admin','revoked') then 'אין היתר יציאה'
      when y.status = 'suspended' then 'ההיתר מושהה כרגע'
      when y.status = 'expired' then 'תוקף ההיתר הסתיים'
      when d in (5,6) then 'אין לימודים היום'
      when not (d = any(st.exit_days)) then 'היום אין חוק יולי'
      when y.lv is null then 'היום אין לו.ה יציאה לפי חוק יולי'
      else 'יש היתר להיום, אבל רק מ-' || y.lv
    end
  from y
  where p_q is not null or y.allowed
  order by y.full_name
  limit case when p_q is null then 2000 else 50 end;
end $$;

-- 2. הגבלת אורך לטקסטים (מה אעשה בזמן היציאה, סיבות)
alter table permits drop constraint if exists permits_plan_len;
alter table permits add constraint permits_plan_len check (length(plan) <= 1000) not valid;
alter table audit_log drop constraint if exists audit_reason_len;
alter table audit_log add constraint audit_reason_len check (length(reason) <= 1000) not valid;
