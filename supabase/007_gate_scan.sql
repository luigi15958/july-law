-- =====================================================================
-- חוק יולי · סריקת ברקוד בשער ורישום יציאות
-- להריץ פעם אחת ב-SQL Editor של Supabase.
-- =====================================================================

-- מספר ההיתר שבברקוד (10 ספרות). אותה נוסחה כמו באפליקציה (web/js/barcode.js).
create or replace function permit_number(pid uuid) returns text language sql immutable as $$
  select lpad((('x' || substr(replace(pid::text, '-', ''), 1, 12))::bit(48)::bigint % 10000000000)::text, 10, '0')
$$;

-- יומן יציאות מהשער
create table if not exists gate_exits(
  id bigint generated always as identity primary key,
  permit_id uuid not null references permits(id) on delete cascade,
  student_id uuid not null references people(id) on delete cascade,
  at timestamptz not null default now(),
  by_id uuid references people(id) on delete set null,
  by_name text not null,
  how text not null default 'scan'        -- scan / search
);
create index if not exists gate_exits_at_idx on gate_exits(at);
alter table gate_exits enable row level security;   -- רק דרך הפונקציות למטה
revoke all on gate_exits from anon, authenticated;

-- בדיקת היתר אחד (לפי ההיתר עצמו, לא לפי השם)
create or replace function gate_check(p_permit uuid)
returns table(student_id uuid, full_name text, grade text, photo_path text, ok boolean, why text, permit_id uuid, exited_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare t timestamp; d int; hm text; st settings; p permits; s people; lv text; latest uuid; ex timestamptz;
begin
  if my_role() not in ('gate','admin','sysadmin') then raise exception 'אין לך הרשאה למסך השער'; end if;
  perform expire_due();
  select * into st from settings where id = 1;
  select * into p from permits where id = p_permit;
  if p.id is null then return; end if;
  select * into s from people where id = p.student_id;
  select id into latest from permits q where q.student_id = s.id order by q.created_at desc limit 1;
  t := app_now() at time zone 'Asia/Jerusalem';
  d := extract(dow from t)::int;
  hm := to_char(t, 'HH24:MI');
  lv := p.days ->> d::text;
  select max(e.at) into ex from gate_exits e where e.permit_id = p.id and (e.at at time zone 'Asia/Jerusalem')::date = t::date;
  return query select s.id, s.full_name, s.grade, p.photo_path,
    (latest = p.id and s.active and p.status = 'active' and d = any(st.exit_days) and lv is not null and hm >= lv),
    case
      when latest <> p.id then 'הברקוד שייך להיתר ישן שכבר לא בתוקף'
      when not s.active then 'הלומד.ת לא פעיל.ה במערכת'
      when p.status = 'active' and d = any(st.exit_days) and lv is not null and hm >= lv then 'יציאה מ-' || lv
      when p.status in ('draft','pending_mentor','pending_parent','pending_admin') then 'ההיתר עוד לא אושר'
      when p.status = 'revoked' then 'ההיתר נשלל'
      when p.status = 'suspended' then 'ההיתר מושהה כרגע'
      when p.status = 'expired' then 'תוקף ההיתר הסתיים'
      when d in (5,6) then 'אין לימודים היום'
      when not (d = any(st.exit_days)) then 'היום אין חוק יולי'
      when lv is null then 'היום אין לו.ה יציאה לפי חוק יולי'
      else 'יש היתר להיום, אבל רק מ-' || lv
    end, p.id, ex;
end $$;

-- סריקה: מספר ברקוד -> בדיקת ההיתר
create or replace function gate_scan(p_code text)
returns table(student_id uuid, full_name text, grade text, photo_path text, ok boolean, why text, permit_id uuid, exited_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if my_role() not in ('gate','admin','sysadmin') then raise exception 'אין לך הרשאה למסך השער'; end if;
  select id into pid from permits where permit_number(id) = regexp_replace(coalesce(p_code, ''), '\D', '', 'g') order by created_at desc limit 1;
  if pid is null then return; end if;
  return query select * from gate_check(pid);
end $$;

-- רישום יציאה (רק כשמותר לצאת עכשיו)
create or replace function gate_log_exit(p_permit uuid, p_how text default 'scan') returns timestamptz
language plpgsql security definer set search_path = public as $$
declare r record; a people; at_ timestamptz;
begin
  select * into r from gate_check(p_permit);
  if not found or not r.ok then raise exception 'אי אפשר לרשום יציאה: %', coalesce(r.why, 'ההיתר לא נמצא'); end if;
  select * into a from people where id = me();
  insert into gate_exits(permit_id, student_id, by_id, by_name, how)
    values (p_permit, r.student_id, a.id, a.full_name, case when p_how = 'search' then 'search' else 'scan' end)
    returning gate_exits.at into at_;
  return at_;
end $$;

-- היציאות של היום
create or replace function gate_exits_today()
returns table(at timestamptz, student_id uuid, full_name text, grade text, by_name text, how text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if my_role() not in ('gate','admin','sysadmin') then raise exception 'אין לך הרשאה למסך השער'; end if;
  return query select e.at, s.id, s.full_name, s.grade, e.by_name, e.how
    from gate_exits e join people s on s.id = e.student_id
   where (e.at at time zone 'Asia/Jerusalem')::date = (app_now() at time zone 'Asia/Jerusalem')::date
   order by e.at desc limit 200;
end $$;

-- גם תוצאות החיפוש בשם מחזירות את מספר ההיתר, כדי שאפשר יהיה לרשום יציאה מהן
create or replace function gate_find(p_q text)
returns table(student_id uuid, full_name text, grade text, photo_path text, ok boolean, why text, permit_id uuid, exited_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare pid uuid; sid uuid;
begin
  if my_role() not in ('gate','admin','sysadmin') then raise exception 'אין לך הרשאה למסך השער'; end if;
  for sid in select s.id from people s where s.role = 'student' and s.active and s.full_name ilike '%' || p_q || '%' order by s.full_name limit 20 loop
    select q.id into pid from permits q where q.student_id = sid order by q.created_at desc limit 1;
    if pid is null then
      return query select s.id, s.full_name, s.grade, null::text, false, 'אין היתר יציאה'::text, null::uuid, null::timestamptz from people s where s.id = sid;
    else
      return query select * from gate_check(pid);
    end if;
  end loop;
end $$;

revoke execute on function gate_check(uuid), gate_scan(text), gate_log_exit(uuid, text), gate_exits_today(), gate_find(text) from public, anon;
grant execute on function gate_check(uuid), gate_scan(text), gate_log_exit(uuid, text), gate_exits_today(), gate_find(text) to authenticated;
