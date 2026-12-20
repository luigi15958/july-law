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
