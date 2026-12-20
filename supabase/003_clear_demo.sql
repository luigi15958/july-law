-- =====================================================================
-- חוק יולי · מחיקת נתוני הדמה לפני מעבר לנתונים אמיתיים
-- מוחק את כל הבקשות, היומן והאנשים, חוץ מחשבונות מנהל.ת המערכת.
-- זהירות: אין דרך לבטל את הפעולה הזו.
-- =====================================================================
begin;
alter table audit_log disable trigger audit_immutable;
delete from parent_links;
delete from audit_log;
delete from permits;
delete from acting_as;
delete from guardians;
delete from people where role <> 'sysadmin';
alter table audit_log enable trigger audit_immutable;
update settings set sim_now = null, test_mode = false where id = 1;
commit;
