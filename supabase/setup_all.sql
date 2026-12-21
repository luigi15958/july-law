-- חוק יולי · הקמה בהדבקה אחת: סכמה + נתוני דמה + מנהל.ת מערכת
-- מדביקים את כל הקובץ כמו שהוא ומריצים. את מנהל.ת המערכת מוסיפים אחר כך בשאילתה נפרדת.

-- =====================================================================
-- חוק יולי · סכמת מסד הנתונים (Supabase / Postgres)
-- מריצים פעם אחת ב-SQL Editor של Supabase, לפני seed.sql.
-- כל שינוי סטטוס עובר דרך הפונקציה change_status ונרשם ביומן.
-- =====================================================================

create type app_role as enum ('student','parent','mentor','admin','gate','sysadmin');
create type permit_status as enum ('draft','pending_mentor','pending_parent','pending_admin','active','suspended','revoked','expired');

-- ---------- הגדרות (שורה אחת) ----------
create table settings(
  id int primary key default 1 check (id = 1),
  year_end date not null default '2027-06-20',
  eligible_grades text[] not null default '{ז׳,ח׳,ט׳}',
  exit_days int[] not null default '{0,1,3,4}',          -- 0=ראשון ... 4=חמישי (שלישי ושישי לא)
  exit_times text[] not null default '{12:40,13:20}',
  exit_labels text[] not null default '{בסוף שעה 5,בסוף שעה 6}',
  link_days int not null default 7,                      -- תוקף קישור להורה
  test_mode boolean not null default true,               -- מאפשר למנהל.ת מערכת "לפעול בתור" ושעון בדיקה
  sim_now timestamptz,                                    -- שעון בדיקה (רק כש-test_mode)
  school_name text not null default 'בית הספר הדמוקרטי הוד השרון'
);
insert into settings default values;

-- ---------- אנשים ----------
create table people(
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  email text unique,                 -- חשבון Google להתחברות (לא חובה להורים)
  full_name text not null,
  role app_role not null,
  grade text,                        -- ללומדים
  mentor_id uuid references people(id),
  phone text,                        -- להורים: לשליחת וואטסאפ
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index people_mentor_idx on people(mentor_id);
create index people_user_idx on people(user_id);

create table guardians(
  student_id uuid not null references people(id) on delete cascade,
  parent_id uuid not null references people(id) on delete cascade,
  primary key(student_id, parent_id)
);
create index guardians_parent_idx on guardians(parent_id);

-- ---------- בקשות / היתרים ----------
create table permits(
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references people(id),
  status permit_status not null default 'draft',
  plan text not null default '',
  days jsonb not null default '{}'::jsonb,       -- {"0":"12:40","3":"13:20"}
  photo_path text,
  agree boolean not null default false,
  checks jsonb not null default '[]'::jsonb,     -- רשימת הבדיקה של החונך.ת
  expires date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index permits_student_idx on permits(student_id);
create unique index permits_one_open on permits(student_id) where status not in ('revoked','expired');

-- ---------- יומן פעולות: רק הוספה ----------
create table audit_log(
  id bigint generated always as identity primary key,
  permit_id uuid not null references permits(id),
  student_id uuid not null references people(id),
  from_status permit_status,
  to_status permit_status not null,
  actor_id uuid references people(id),
  actor_name text not null,
  actor_role text not null,
  real_user text,                    -- החשבון שהיה מחובר בפועל (שונה במצב בדיקה)
  reason text not null default '',
  at timestamptz not null default now()
);
create index audit_permit_idx on audit_log(permit_id);
create index audit_student_idx on audit_log(student_id);

create function forbid_change() returns trigger language plpgsql as $$
begin raise exception 'יומן הפעולות לא ניתן לשינוי או למחיקה'; end $$;
create trigger audit_immutable before update or delete on audit_log
  for each row execute function forbid_change();

-- ---------- קישורים אישיים להורים ----------
create table parent_links(
  token text primary key default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  permit_id uuid not null references permits(id),
  parent_id uuid not null references people(id),
  created_by uuid references people(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index parent_links_permit_idx on parent_links(permit_id);

-- ---------- "פועל.ת בתור" למצב בדיקה ----------
create table acting_as(
  user_id uuid primary key references auth.users(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade
);

-- ---------- דופק: השער מאזין לשינויים כאן ----------
create table pulse(id int primary key default 1 check (id = 1), at timestamptz not null default now());
insert into pulse default values;

-- =====================================================================
-- פונקציות עזר
-- =====================================================================
create function app_now() returns timestamptz language sql stable security definer set search_path = public as $$
  select coalesce((select sim_now from settings where id = 1 and test_mode), now())
$$;

create function real_person() returns uuid language sql stable security definer set search_path = public as $$
  select id from people where user_id = auth.uid() and active
$$;

create function me() returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select a.person_id from acting_as a
       join settings s on s.id = 1 and s.test_mode
       join people r on r.user_id = a.user_id and r.role = 'sysadmin' and r.active
      where a.user_id = auth.uid()),
    real_person())
$$;

create function my_role() returns app_role language sql stable security definer set search_path = public as $$
  select role from people where id = me()
$$;

create function is_my_mentee(sid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from people where id = sid and mentor_id = me())
$$;

create function can_see_student(sid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select case my_role()
    when 'student' then sid = me()
    when 'mentor' then is_my_mentee(sid)
    when 'admin' then true
    when 'sysadmin' then true
    else false end
$$;

create function can_see_person(pid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select pid = me()
    or my_role() in ('admin','sysadmin')
    or exists(select 1 from people where id = pid and role in ('mentor','admin'))
    or (my_role() = 'mentor' and (
          is_my_mentee(pid)
          or exists(select 1 from guardians g join people s on s.id = g.student_id
                     where g.parent_id = pid and s.mentor_id = me())))
    or (my_role() = 'student' and exists(select 1 from guardians where parent_id = pid and student_id = me()))
$$;

create function end_of(d date) returns timestamptz language sql stable as $$
  select ((d + 1)::timestamp at time zone 'Asia/Jerusalem')
$$;

-- רישום ביומן (פנימי)
create function write_log(p permits, p_from permit_status, p_to permit_status, p_reason text,
                          p_actor uuid, p_name text, p_role text, p_real text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log(permit_id, student_id, from_status, to_status, actor_id, actor_name, actor_role, real_user, reason)
  values (p.id, p.student_id, p_from, p_to, p_actor, p_name, p_role,
          coalesce(p_real, auth.jwt() ->> 'email'), coalesce(p_reason, ''));
  update pulse set at = now() where id = 1;
end $$;

-- פג תוקף: כל מה שעבר את סוף השנה
create function expire_due() returns int language plpgsql security definer set search_path = public as $$
declare p permits; n int := 0;
begin
  for p in select * from permits
            where status not in ('revoked','expired') and app_now() >= end_of(expires)
            for update loop
    update permits set status = 'expired', updated_at = now() where id = p.id;
    perform write_log(p, p.status, 'expired', 'הסתיימה שנת הלימודים (' || to_char(p.expires, 'DD.MM.YYYY') || ')',
                      null, 'מערכת', 'system', 'system');
    update parent_links set used_at = now() where permit_id = p.id and used_at is null;
    n := n + 1;
  end loop;
  return n;
end $$;

-- =====================================================================
-- פעולות (RPC)
-- =====================================================================

-- פתיחת בקשה חדשה על ידי לומד.ת
create function create_permit() returns permits language plpgsql security definer set search_path = public as $$
declare st settings; s people; p permits;
begin
  perform expire_due();
  select * into st from settings where id = 1;
  select * into s from people where id = me();
  if s.id is null or s.role <> 'student' then raise exception 'רק לומד.ת יכול.ה לפתוח בקשה'; end if;
  if not (s.grade = any(st.eligible_grades)) then raise exception 'חוק יולי פתוח לשכבות % בלבד', array_to_string(st.eligible_grades, ', '); end if;
  if exists(select 1 from permits where student_id = s.id and status not in ('revoked','expired')) then
    raise exception 'כבר יש לך בקשה פתוחה';
  end if;
  if exists(select 1 from permits where student_id = s.id and status = 'revoked' and expires >= (app_now() at time zone 'Asia/Jerusalem')::date) then
    raise exception 'הזכות נשללה לשנה הזו. אפשר לפנות לחונך.ת או להנהלה';
  end if;
  if app_now() >= end_of(st.year_end) then raise exception 'שנת הלימודים הסתיימה'; end if;
  insert into permits(student_id, expires) values (s.id, st.year_end) returning * into p;
  perform write_log(p, null, 'draft', 'בקשה נוצרה', s.id, s.full_name, 'student');
  return p;
end $$;

-- עדכון רשימת הבדיקה של החונך.ת
create function set_checks(p_permit uuid, p_checks jsonb) returns permits language plpgsql security definer set search_path = public as $$
declare p permits;
begin
  select * into p from permits where id = p_permit for update;
  if p.id is null then raise exception 'הבקשה לא נמצאה'; end if;
  if p.status <> 'pending_mentor' then raise exception 'אפשר לסמן רק כשהבקשה ממתינה לחונך.ת'; end if;
  if not ((my_role() = 'mentor' and is_my_mentee(p.student_id)) or my_role() in ('admin','sysadmin')) then
    raise exception 'אין לך הרשאה לפעולה הזו';
  end if;
  if jsonb_typeof(p_checks) <> 'array' then raise exception 'רשימת בדיקה לא תקינה'; end if;
  update permits set checks = p_checks, updated_at = now() where id = p.id returning * into p;
  return p;
end $$;

-- כל שינוי סטטוס של צוות או לומד.ת עובר כאן
create function change_status(p_permit uuid, p_to permit_status, p_reason text default '')
returns permits language plpgsql security definer set search_path = public as $$
declare
  p permits; s people; a people; st settings;
  r app_role := my_role(); ok boolean := false; need_reason boolean := false;
  k text; v text; n int := 0; from_s permit_status;
begin
  perform expire_due();
  select * into a from people where id = me();
  if a.id is null then raise exception 'החשבון לא רשום במערכת'; end if;
  select * into p from permits where id = p_permit for update;
  if p.id is null then raise exception 'הבקשה לא נמצאה'; end if;
  select * into s from people where id = p.student_id;
  select * into st from settings where id = 1;
  p_reason := coalesce(trim(p_reason), '');
  from_s := p.status;

  if p.status = 'draft' and p_to = 'pending_mentor' then
    ok := r = 'student' and p.student_id = a.id;
    if ok then
      if length(trim(p.plan)) = 0 then raise exception 'צריך לכתוב מה תעשה.י בזמן היציאה'; end if;
      if not p.agree then raise exception 'צריך לאשר שקראת את חוק יולי'; end if;
      if p.photo_path is null or p.photo_path not like s.id::text || '/%' then raise exception 'צריך להעלות תמונה לזיהוי בשער'; end if;
      if jsonb_typeof(p.days) <> 'object' then raise exception 'ימי היציאה לא תקינים'; end if;
      for k, v in select key, value #>> '{}' from jsonb_each(p.days) loop
        if not (k ~ '^[0-6]$' and k::int = any(st.exit_days)) then raise exception 'אי אפשר לצאת ביום הזה'; end if;
        if not (v = any(st.exit_times)) then raise exception 'שעת יציאה לא תקינה'; end if;
        n := n + 1;
      end loop;
      if n = 0 then raise exception 'צריך לבחור לפחות יום אחד ושעת יציאה'; end if;
      if p_reason = '' then p_reason := 'הבקשה נשלחה'; end if;
    end if;

  elsif p.status = 'pending_mentor' and p_to = 'pending_parent' then
    ok := (r = 'mentor' and s.mentor_id = a.id) or r in ('admin','sysadmin');
    if ok and not (jsonb_typeof(p.checks) = 'array' and jsonb_array_length(p.checks) >= 5
                   and not exists(select 1 from jsonb_array_elements(p.checks) e where e <> 'true'::jsonb)) then
      raise exception 'צריך לסמן את כל סעיפי רשימת הבדיקה';
    end if;

  elsif p.status in ('pending_mentor','pending_parent','pending_admin') and p_to = 'draft' then
    ok := (r = 'mentor' and s.mentor_id = a.id and p.status = 'pending_mentor') or r in ('admin','sysadmin');
    need_reason := true;

  elsif p.status = 'pending_parent' and p_to = 'pending_admin' then
    -- אישור הורה שהתקבל בטלפון או בעל פה (בדרך כלל ההורה מאשר.ת בקישור)
    ok := r in ('admin','sysadmin');
    need_reason := true;

  elsif p.status = 'pending_admin' and p_to = 'active' then
    ok := r in ('admin','sysadmin');

  elsif p.status = 'active' and p_to = 'suspended' then
    ok := r in ('admin','sysadmin'); need_reason := true;

  elsif p.status = 'suspended' and p_to = 'active' then
    ok := r in ('admin','sysadmin');
    if p_reason = '' then p_reason := 'חידוש ההיתר'; end if;

  elsif p.status in ('pending_mentor','pending_parent','pending_admin','active','suspended') and p_to = 'revoked' then
    ok := r in ('admin','sysadmin'); need_reason := true;

  else
    raise exception 'מעבר לא חוקי: % ← %', p.status, p_to;
  end if;

  if not ok then raise exception 'אין לך הרשאה לפעולה הזו'; end if;
  if need_reason and p_reason = '' then raise exception 'צריך לכתוב סיבה'; end if;

  if p_to = 'draft' then
    update permits set status = p_to, checks = '[]', agree = false, updated_at = now() where id = p.id returning * into p;
  else
    update permits set status = p_to, updated_at = now() where id = p.id returning * into p;
  end if;
  if p_to in ('draft','revoked','pending_admin') then
    update parent_links set used_at = now() where permit_id = p.id and used_at is null;
  end if;
  perform write_log(p, from_s, p_to, p_reason, a.id, a.full_name, a.role::text);
  return p;
end $$;

-- יצירת קישור אישי להורה (לשליחה בוואטסאפ)
create function create_parent_link(p_permit uuid, p_parent uuid)
returns table(token text, expires_at timestamptz) language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare p permits; s people; st settings;
begin
  select * into p from permits where id = p_permit;
  if p.id is null then raise exception 'הבקשה לא נמצאה'; end if;
  select * into s from people where id = p.student_id;
  select * into st from settings where id = 1;
  if not ((my_role() = 'mentor' and s.mentor_id = me()) or my_role() in ('admin','sysadmin')) then
    raise exception 'אין לך הרשאה לפעולה הזו';
  end if;
  if p.status <> 'pending_parent' then raise exception 'הבקשה לא ממתינה להורה'; end if;
  if not exists(select 1 from guardians g where g.student_id = s.id and g.parent_id = p_parent) then
    raise exception 'ההורה לא משויך.ת ללומד.ת הזה';
  end if;
  update parent_links l set used_at = now() where l.permit_id = p.id and l.parent_id = p_parent and l.used_at is null;
  return query
    insert into parent_links(permit_id, parent_id, created_by, expires_at)
    values (p.id, p_parent, me(), least(now() + make_interval(days => st.link_days), end_of(p.expires)))
    returning parent_links.token, parent_links.expires_at;
end $$;

-- ההורה פותח.ת את הקישור (בלי התחברות)
create function parent_view(p_token text) returns jsonb language plpgsql security definer set search_path = public as $$
declare l parent_links; p permits; s people; par people; m people; mlog audit_log; st settings;
begin
  select * into l from parent_links where token = p_token;
  if l.token is null then return jsonb_build_object('ok', false, 'why', 'הקישור לא נמצא. בקשו מהחונך.ת קישור חדש.'); end if;
  select * into p from permits where id = l.permit_id;
  select * into s from people where id = p.student_id;
  select * into par from people where id = l.parent_id;
  select * into m from people where id = s.mentor_id;
  select * into st from settings where id = 1;
  select * into mlog from audit_log where permit_id = p.id and from_status = 'pending_mentor' and to_status = 'pending_parent' order by id desc limit 1;
  return jsonb_build_object(
    'ok', l.used_at is null and l.expires_at > now() and p.status = 'pending_parent',
    'why', case when l.used_at is not null then 'הקישור כבר שימש או הוחלף בקישור חדש.'
                when l.expires_at <= now() then 'תוקף הקישור הסתיים. בקשו מהחונך.ת קישור חדש.'
                when p.status <> 'pending_parent' then 'הבקשה כבר לא ממתינה לאישור הורה.'
                else '' end,
    'parent', par.full_name, 'student', s.full_name, 'grade', s.grade,
    'mentor', m.full_name, 'mentor_at', mlog.at,
    'plan', p.plan, 'days', p.days, 'expires', p.expires, 'link_expires', l.expires_at,
    'times', st.exit_times, 'labels', st.exit_labels, 'exit_days', st.exit_days, 'school', st.school_name);
end $$;

-- ההורה מאשר.ת או לא מאשר.ת
create function parent_decide(p_token text, p_approve boolean, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare l parent_links; p permits; par people; to_s permit_status;
begin
  perform expire_due();
  select * into l from parent_links where token = p_token for update;
  if l.token is null or l.used_at is not null or l.expires_at <= now() then raise exception 'הקישור לא בתוקף'; end if;
  select * into p from permits where id = l.permit_id for update;
  if p.status <> 'pending_parent' then raise exception 'הבקשה כבר לא ממתינה לאישור הורה'; end if;
  select * into par from people where id = l.parent_id;
  p_reason := coalesce(trim(p_reason), '');
  if not p_approve and p_reason = '' then raise exception 'צריך לכתוב סיבה'; end if;
  to_s := case when p_approve then 'pending_admin'::permit_status else 'draft'::permit_status end;
  if p_approve then
    update permits set status = to_s, updated_at = now() where id = p.id;
  else
    update permits set status = to_s, checks = '[]', agree = false, updated_at = now() where id = p.id;
  end if;
  update parent_links set used_at = now() where permit_id = p.id and used_at is null;
  perform write_log(p, 'pending_parent', to_s, case when p_approve then '' else p_reason end,
                    par.id, par.full_name, 'parent', 'קישור אישי להורה');
  return jsonb_build_object('ok', true, 'status', to_s);
end $$;

-- מסך השער: מי רשאי.ת לצאת עכשיו (בלי q) או חיפוש שם (עם q)
create function gate_now(p_q text default null)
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
  limit 50;
end $$;

-- מצב בדיקה: מנהל.ת מערכת פועל.ת בתור מישהו אחר
create function set_acting_as(p_person uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from people where user_id = auth.uid() and role = 'sysadmin' and active) then
    raise exception 'רק מנהל.ת מערכת';
  end if;
  if p_person is null then
    delete from acting_as where user_id = auth.uid();
  else
    if not (select test_mode from settings where id = 1) then raise exception 'מצב בדיקה כבוי'; end if;
    insert into acting_as(user_id, person_id) values (auth.uid(), p_person)
      on conflict (user_id) do update set person_id = excluded.person_id;
  end if;
end $$;

-- מי אני (כולל אם אני מנהל.ת מערכת אמיתי.ת)
create function whoami() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'me', (select to_jsonb(p) - 'user_id' from people p where id = me()),
    'real', (select to_jsonb(p) - 'user_id' from people p where id = real_person()),
    'email', auth.jwt() ->> 'email')
$$;

-- מצב בדיקה: רשימת כל האנשים לבורר "פועל.ת בתור"
create function test_people() returns table(id uuid, full_name text, role app_role)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.role from people p
   where p.active
     and exists(select 1 from people r where r.user_id = auth.uid() and r.role = 'sysadmin' and r.active)
     and (select test_mode from settings where settings.id = 1)
   order by p.role, p.full_name
$$;

-- קישור חשבון Google לשורה בטבלת people לפי כתובת המייל
create function link_me() returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := lower(auth.jwt() ->> 'email');
begin
  if auth.uid() is null then raise exception 'לא מחובר.ת'; end if;
  update people set user_id = auth.uid()
   where lower(email) = e and user_id is null and active
     and not exists(select 1 from people where user_id = auth.uid());
  return whoami();
end $$;

-- =====================================================================
-- הרשאות ו-RLS
-- =====================================================================
alter table settings enable row level security;
alter table people enable row level security;
alter table guardians enable row level security;
alter table permits enable row level security;
alter table audit_log enable row level security;
alter table parent_links enable row level security;
alter table acting_as enable row level security;
alter table pulse enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant select on settings, people, guardians, permits, audit_log, pulse to authenticated;
grant update on settings to authenticated;
grant insert, update, delete on people, guardians to authenticated;
grant update (plan, days, photo_path, agree) on permits to authenticated;

create policy settings_read on settings for select to authenticated using (true);
create policy settings_write on settings for update to authenticated
  using (my_role() = 'sysadmin') with check (my_role() = 'sysadmin');

create policy people_read on people for select to authenticated using (can_see_person(id));
create policy people_write on people for all to authenticated
  using (my_role() = 'sysadmin') with check (my_role() = 'sysadmin');

create policy guardians_read on guardians for select to authenticated
  using (my_role() in ('admin','sysadmin') or student_id = me() or (my_role() = 'mentor' and is_my_mentee(student_id)));
create policy guardians_write on guardians for all to authenticated
  using (my_role() = 'sysadmin') with check (my_role() = 'sysadmin');

create policy permits_read on permits for select to authenticated using (can_see_student(student_id));
create policy permits_student_edit on permits for update to authenticated
  using (student_id = me() and status = 'draft' and my_role() = 'student')
  with check (student_id = me() and status = 'draft');

create policy audit_read on audit_log for select to authenticated using (can_see_student(student_id));
create policy pulse_read on pulse for select to authenticated using (true);

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function app_now(), me(), my_role(), real_person(), is_my_mentee(uuid), can_see_student(uuid),
  can_see_person(uuid), end_of(date), create_permit(), set_checks(uuid, jsonb), change_status(uuid, permit_status, text),
  create_parent_link(uuid, uuid), gate_now(text), set_acting_as(uuid), test_people(), whoami(), link_me() to authenticated;
grant execute on function parent_view(text), parent_decide(text, boolean, text) to anon, authenticated;

-- =====================================================================
-- תמונות (Supabase Storage, תיקייה פרטית)
-- =====================================================================
insert into storage.buckets(id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;

create function photo_owner(obj_name text) returns uuid language sql immutable as $$
  select case when split_part(obj_name, '/', 1) ~ '^[0-9a-f-]{36}$' then split_part(obj_name, '/', 1)::uuid end
$$;
grant execute on function photo_owner(text) to authenticated;

create policy photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and my_role() = 'student' and photo_owner(name) = me());
create policy photos_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (my_role() in ('gate','admin','sysadmin')
         or photo_owner(name) = me() or is_my_mentee(photo_owner(name))));

-- =====================================================================
-- עדכון מיידי לשער (Realtime)
-- =====================================================================
alter publication supabase_realtime add table pulse;

-- =====================================================================
-- חוק יולי · נתוני דמה לבדיקה (שמות וטלפונים פיקטיביים)
-- מריצים אחרי 001_schema.sql. לפני ייבוא נתונים אמיתיים מריצים 003_clear_demo.sql.
-- =====================================================================
do $$
declare
  m uuid[]; s uuid; pid uuid; a uuid; p permits; k int := 0;
  kids text[][] := array[
    ['נועה ב.','ט׳','מיכל ב.','אבי ב.'], ['איתי ש.','ח׳','רונית ש.',''], ['מאיה ר.','ט׳','יעל ר.','גיל ר.'],
    ['עומר ג.','ח׳','ענבל ג.','דורון ג.'], ['תמר ל.','ז׳','אסנת ל.',''], ['יונתן א.','ט׳','הדס א.','אלון א.'],
    ['שירה ד.','ז׳','לימור ד.','עידו ד.'], ['אדם פ.','ח׳','קרן פ.',''], ['ליה מ.','ח׳','שני מ.','תומר מ.'],
    ['רועי ק.','י׳','סיגל ק.','רון ק.']];
  plans text[] := array['אימון כדורסל בקבוצה העירונית','שיעור פסנתר במרכז המוזיקה','התנדבות במעון יום לגיל הרך',
    'עבודה על פרויקט הגמר בסטודיו בבית','הכנה למבחן בחוג המתמטיקה','חוג רובוטיקה במתנ״ס','לימוד עצמאי בספרייה העירונית','משמרת התנדבות בגינה הקהילתית'];
  states text[] := array['active','active','active','pending_mentor','pending_parent','pending_admin','suspended','revoked'];
  dd jsonb[] := array['{"0":"12:40","1":"12:40","3":"13:20","4":"12:40"}','{"0":"13:20","1":"12:40","4":"13:20"}',
    '{"1":"13:20","3":"12:40"}','{"0":"12:40","4":"12:40"}','{"0":"13:20","1":"13:20","3":"13:20","4":"13:20"}',
    '{"3":"12:40","4":"12:40"}','{"0":"12:40","1":"12:40"}','{"1":"13:20","4":"12:40"}']::jsonb[];
  path text[]; st text; t timestamptz; i int; n int := 1;
  who people;
begin
  insert into people(full_name, role) values ('דנה ח. (דמה)','mentor'),('אורי נ. (דמה)','mentor'),('רותם ס. (דמה)','mentor');
  select array_agg(id order by full_name) into m from people where role = 'mentor';
  insert into people(full_name, role) values ('שרון ט. (דמה)','admin') returning id into a;
  insert into people(full_name, role) values ('עמדת השער (דמה)','gate');

  for i in 1..10 loop
    insert into people(full_name, role, grade, mentor_id) values (kids[i][1], 'student', kids[i][2], m[1 + (i - 1) % 3]) returning id into s;
    insert into people(full_name, role, phone) values (kids[i][3], 'parent', '050000' || lpad(n::text, 4, '0')) returning id into pid; n := n + 1;
    insert into guardians values (s, pid);
    if kids[i][4] <> '' then
      insert into people(full_name, role, phone) values (kids[i][4], 'parent', '050000' || lpad(n::text, 4, '0')) returning id into pid; n := n + 1;
      insert into guardians values (s, pid);
    end if;

    if i <= 8 then
      st := states[i];
      path := case st
        when 'pending_mentor' then array['pending_mentor']
        when 'pending_parent' then array['pending_mentor','pending_parent']
        when 'pending_admin' then array['pending_mentor','pending_parent','pending_admin']
        when 'active' then array['pending_mentor','pending_parent','pending_admin','active']
        when 'suspended' then array['pending_mentor','pending_parent','pending_admin','active','suspended']
        when 'revoked' then array['pending_mentor','pending_parent','pending_admin','active','suspended','active','revoked'] end;
      t := timestamptz '2026-11-01 09:15+02' + make_interval(days => i * 2);
      insert into permits(student_id, plan, days, agree, expires, created_at)
        values (s, plans[i], dd[i], true, (select year_end from settings), t) returning * into p;
      insert into audit_log(permit_id, student_id, to_status, actor_id, actor_name, actor_role, real_user, reason, at)
        values (p.id, s, 'draft', s, kids[i][1], 'student', 'seed', 'בקשה נוצרה', t);
      for k in 1..array_length(path, 1) loop
        t := t + interval '20 hours';
        select * into who from people where id = case
          when path[k] = 'pending_mentor' then s
          when path[k] = 'pending_parent' then m[1 + (i - 1) % 3]
          when path[k] = 'pending_admin' then (select parent_id from guardians where student_id = s limit 1)
          else a end;
        insert into audit_log(permit_id, student_id, from_status, to_status, actor_id, actor_name, actor_role, real_user, reason, at)
          values (p.id, s, p.status, path[k]::permit_status, who.id, who.full_name, who.role::text, 'seed',
                  case path[k] when 'pending_mentor' then 'הבקשה נשלחה'
                               when 'suspended' then 'איחורים חוזרים למפגשי החונכות. נדבר על זה בשיחה ביום חמישי'
                               when 'revoked' then 'יציאה בשעה שלא אושרה, אחרי השהיה קודמת'
                               when 'active' then case when p.status = 'suspended' then 'חזר.ה לעמוד בחובות' else '' end
                               else '' end, t);
        update permits set status = path[k]::permit_status,
               checks = case when path[k] = 'pending_parent' then '[true,true,true,true,true]'::jsonb else checks end
         where id = p.id returning * into p;
      end loop;
    end if;
  end loop;
end $$;

-- שעון בדיקה: יום שני 13:00, כדי שבשער יהיה מה לראות. מכבים במסך מנהל.ת מערכת.
update settings set sim_now = '2026-12-21 13:00+02' where id = 1;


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
