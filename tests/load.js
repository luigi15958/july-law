// Load + race test: ~150 simulated users acting at the same time against a local Postgres
// with the July-law schema. Each request runs in its own transaction as role "authenticated"
// (or "anon" for parents), like PostgREST does. Run: node tests/load.js  (needs the "pg" package)
const { Pool } = require('pg');
const db = new Pool({ host: process.env.PGHOST || '/tmp/pgtest', port: +(process.env.PGPORT || 5499), user: 'postgres', database: process.env.PGDATABASE || 'july_load', max: 60 });
const T = []; const errs = {}; let fails = 0;
const note = (k, e) => { const m = (e.message || String(e)).slice(0, 90); errs[k + ': ' + m] = (errs[k + ': ' + m] || 0) + 1; };
async function call(uid, sql, args = [], role = 'authenticated') {
  const c = await db.connect(); const t0 = Date.now();
  try {
    await c.query('begin');
    await c.query(`select set_config('role', $1, true), set_config('test.uid', $2, true), set_config('test.email', '', true)`, [role, uid || '']);
    const r = await c.query(sql, args);
    await c.query('commit'); return r.rows;
  } catch (e) { await c.query('rollback').catch(() => { }); throw e; }
  finally { T.push(Date.now() - t0); c.release(); }
}
const ok = p => p.then(() => true, () => false);
const all = a => Promise.all(a);
const expect = (cond, msg) => { if (!cond) { fails++; console.log('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };

(async () => {
  const q = (s, a) => db.query(s, a).then(r => r.rows);
  // ---------- setup: sysadmin imports 150 people ----------
  await q(`update settings set test_mode = true, sim_now = '2026-12-21 13:30+02'`);
  const sys = (await q(`insert into people(full_name,email,role) values ('מנהל','sys@load','sysadmin') returning id`))[0].id;
  const sysU = '00000000-0000-4000-8000-000000000001';
  await q(`insert into auth.users values ($1,'sys@load')`, [sysU]); await q(`update people set user_id=$1 where id=$2`, [sysU, sys]);
  const rows = []; const G = ['ז׳', 'ח׳', 'ט׳'];
  for (let m = 1; m <= 15; m++) rows.push({ row: m, name: `חונך ${m}`, email: `m${m}@load`, role: 'mentor' });
  rows.push({ row: 16, name: 'הנהלה', email: 'adm@load', role: 'admin' }, { row: 17, name: 'שער 1', email: 'g1@load', role: 'gate' }, { row: 18, name: 'שער 2', email: 'g2@load', role: 'gate' });
  for (let s = 1; s <= 130; s++) {
    const fam = s % 13 === 0 ? s - 1 : s;  // every 13th student is a sibling of the previous one (shared parents)
    rows.push({ row: 18 + s, name: `לומד ${s}`, email: `s${s}@load`, role: 'student', grade: G[s % 3], mentor: `m${1 + s % 15}@load`,
      parents: [{ name: `אמא ${fam}`, phone: '050' + String(1000000 + fam) }, { name: `אבא ${fam}`, phone: '052' + String(1000000 + fam) }] });
  }
  let t0 = Date.now();
  const imp = (await call(sysU, `select import_people($1::jsonb) r`, [JSON.stringify(rows)]))[0].r;
  console.log(`import: ${imp.added} added, ${imp.parents_added} parents, ${imp.linked} links, ${imp.errors.length} errors (${Date.now() - t0} ms)`);
  expect(imp.added === 148 && imp.errors.length === 0, 'import of 148 people without errors');
  expect(imp.parents_added === 240, `siblings share parents (240 parents, got ${imp.parents_added})`);
  // give every person a login
  const ppl = await q(`select id, email, role, full_name from people where email like '%@load' and role <> 'sysadmin'`);
  for (const p of ppl) { p.uid = p.id; await q(`insert into auth.users values ($1,$2)`, [p.uid, p.email]); await q(`update people set user_id=$1 where id=$1`, [p.uid]); }
  const by = r => ppl.filter(p => p.role === r);
  const students = by('student'), mentors = by('mentor'), admin = by('admin')[0], gates = by('gate');
  console.log(`users: ${students.length} students, ${mentors.length} mentors, 1 admin, ${gates.length} gates + parents`);

  // ---------- phase 1: all students at once, each double-taps "new request" ----------
  console.log('\nphase 1: 130 students open + fill + submit at the same time');
  t0 = Date.now();
  const made = await all(students.map(s => all([ok(call(s.uid, 'select create_permit()')), ok(call(s.uid, 'select create_permit()'))])));
  expect(made.every(([a, b]) => a !== b), 'double tap creates exactly one request per student');
  await all(students.map(async (s, i) => {
    try {
      const days = i % 4 === 0 ? { 1: '12:40', 4: '13:20' } : { 0: '13:20', 1: '13:20', 3: '12:40' };
      await call(s.uid, `update permits set plan='אימון', days=$1::jsonb, photo_path=$2, agree=true where student_id=$3 and status='draft'`, [JSON.stringify(days), s.id + '/p.jpg', s.id]);
      const pid = (await call(s.uid, `select id from permits where student_id=$1`, [s.id]))[0].id; s.pid = pid;
      await call(s.uid, `select change_status($1,'pending_mentor')`, [pid]);
    } catch (e) { note('student', e); }
  }));
  const st1 = await q(`select status, count(*)::int n from permits group by 1`);
  console.log(`  ${Date.now() - t0} ms`, JSON.stringify(st1));
  expect(st1.length === 1 && st1[0].status === 'pending_mentor' && st1[0].n === 130, 'all 130 requests reached the mentor');
  // a student tries to touch someone else's request
  const other = await ok(call(students[0].uid, `select change_status($1,'pending_parent')`, [students[1].pid]));
  expect(!other, 'a student cannot advance another student\'s request');

  // ---------- phase 2: 15 mentors approve all their mentees at once ----------
  console.log('\nphase 2: 15 mentors check + approve + make parent links, in parallel');
  t0 = Date.now();
  const links = {};
  await all(mentors.map(async m => {
    const mine = await call(m.uid, `select p.id, p.student_id from permits p where p.status='pending_mentor'`);   // RLS: only their mentees
    for (const p of mine) {
      try {
        await call(m.uid, `select set_checks($1,'[true,true,true,true,true]')`, [p.id]);
        // mentor taps "approve" twice
        const r = await all([ok(call(m.uid, `select change_status($1,'pending_parent')`, [p.id])), ok(call(m.uid, `select change_status($1,'pending_parent')`, [p.id]))]);
        if (r.filter(Boolean).length !== 1) note('mentor', new Error('double approve result ' + r));
        const par = await call(m.uid, `select parent_id from guardians where student_id=$1`, [p.student_id]);
        links[p.id] = await all(par.map(x => call(m.uid, `select token from create_parent_link($1,$2)`, [p.id, x.parent_id]).then(r => r[0].token)));
      } catch (e) { note('mentor', e); }
    }
  }));
  const st2 = await q(`select status, count(*)::int n from permits group by 1`);
  console.log(`  ${Date.now() - t0} ms`, JSON.stringify(st2));
  expect(st2.length === 1 && st2[0].n === 130 && st2[0].status === 'pending_parent', 'all 130 approved by mentors, each exactly once');
  const dbl = await q(`select count(*)::int n from audit_log where to_status='pending_parent'`);
  expect(dbl[0].n === 130, `no double approval in the log (${dbl[0].n})`);

  // ---------- phase 3: both parents open the link and answer at the same moment ----------
  console.log('\nphase 3: 260 parent links, both parents answer at the same time (no login)');
  t0 = Date.now();
  const pids = Object.keys(links); let declined = 0;
  await all(pids.map(async (pid, i) => {
    const [a, b] = links[pid];
    const no = i % 10 === 0; if (no) declined++;
    const v = await call(null, `select parent_view($1) v`, [a], 'anon');
    if (!v[0].v.ok) note('parent', new Error('view not ok: ' + v[0].v.why));
    const r = await all([ok(call(null, `select parent_decide($1,$2,$3)`, [a, !no, no ? 'לא מסכימים' : ''], 'anon')), ok(call(null, `select parent_decide($1,true,'')`, [b], 'anon'))]);
    if (r.filter(Boolean).length !== 1) note('parent', new Error('both parents succeeded or none: ' + r));
  }));
  const st3 = await q(`select status, count(*)::int n from permits group by 1 order by 1`);
  console.log(`  ${Date.now() - t0} ms`, JSON.stringify(st3));
  const replay = await ok(call(null, `select parent_decide($1,true,'')`, [links[pids[1]][0]], 'anon'));
  expect(!replay, 'a used link cannot be used again');
  const anonRead = await call(null, `select count(*)::int n from people`, [], 'anon').catch(() => [{ n: 'denied' }]);
  expect(anonRead[0].n === 'denied' || anonRead[0].n === 0, 'a parent without login cannot read the people table');
  const pa = await q(`select count(*)::int n from audit_log where from_status='pending_parent'`);
  expect(pa[0].n === 130, `exactly one parent answer per request (${pa[0].n})`);

  // ---------- phase 4: admin approves everything, from two tabs at once ----------
  console.log('\nphase 4: admin approves all from two devices at the same time');
  t0 = Date.now();
  const pend = await call(admin.uid, `select id from permits where status='pending_admin'`);
  const res4 = await all(pend.map(p => all([ok(call(admin.uid, `select change_status($1,'active')`, [p.id])), ok(call(admin.uid, `select change_status($1,'active')`, [p.id]))])));
  expect(res4.every(([a, b]) => a !== b), `each approved exactly once (${pend.length} requests)`);
  console.log(`  ${Date.now() - t0} ms`);

  // ---------- phase 5: rush hour at the gate ----------
  console.log('\nphase 5: 13:30 rush: 2 gates scan everyone, 5 screens refresh, admin suspends 10, students look at their card');
  await q(`update settings set sim_now='2026-12-21 13:30+02'`);  // Monday
  const active = await q(`select p.id, permit_number(p.id) code, p.days, s.full_name from permits p join people s on s.id=p.student_id where p.status='active'`);
  const suspendList = active.slice(0, 10);
  t0 = Date.now();
  const scanRes = [];
  await all([
    ...active.map((p, i) => (async () => {
      const g = gates[i % 2];
      try {
        const r = (await call(g.uid, `select * from gate_scan($1)`, [p.code]))[0];
        scanRes.push(r);
        if (r && r.ok) await call(g.uid, `select gate_log_exit($1,'scan')`, [p.id]).catch(e => note('gate-exit', e));
      } catch (e) { note('gate', e); }
    })()),
    ...suspendList.map(p => call(admin.uid, `select change_status($1,'suspended','בדיקת עומס')`, [p.id]).catch(e => note('suspend', e))),
    ...Array.from({ length: 5 }, (_, k) => (async () => { for (let i = 0; i < 6; i++) await call(gates[k % 2].uid, `select count(*) from gate_now(null)`).catch(e => note('gate_now', e)); })()),
    ...students.map(s => call(s.uid, `select * from permits where student_id=$1`, [s.id]).catch(e => note('student-read', e))),
  ]);
  console.log(`  ${Date.now() - t0} ms; scanned ${scanRes.length}`);
  const okScan = scanRes.filter(r => r && r.ok).length, mondayAllowed = active.filter(p => p.days['1']).length;
  console.log(`  allowed by scan: ${okScan}; with a Monday exit: ${mondayAllowed}; suspended during rush: 10`);
  expect(okScan <= mondayAllowed && okScan >= mondayAllowed - 10, 'scan results match the Monday plan (minus the ones suspended mid-rush)');
  const ex = await q(`select count(*)::int n, count(distinct permit_id)::int d from gate_exits`);
  const refused = Object.entries(errs).filter(([k]) => k.startsWith('gate-exit: אי אפשר לרשום יציאה: ההיתר מושהה')).reduce((a, [, n]) => a + n, 0);
  expect(ex[0].n === ex[0].d && ex[0].n === okScan - refused, `each allowed student logged exactly once (${ex[0].n}; ${refused} refused because they were suspended between scan and tap)`);
  const badEx = await q(`select count(*)::int n from gate_exits e join permits p on p.id=e.permit_id where not (p.days ? '1')`);
  expect(badEx[0].n === 0, 'no exit logged for a student without a Monday exit');
  const list = (await call(gates[0].uid, `select count(*)::int n from gate_now(null)`))[0].n;
  const stillOk = (await q(`select count(*)::int n from permits where status='active' and days ? '1'`))[0].n;
  expect(list === stillOk, `"allowed now" list is complete, not cut at 50 (${list} of ${stillOk})`);
  // gate of another kind cannot log an exit for a suspended student
  const susp = await ok(call(gates[0].uid, `select gate_log_exit($1,'scan')`, [suspendList[0].id]));
  expect(!susp, 'cannot log an exit for a suspended permit');
  const stu = await ok(call(students[5].uid, `select * from gate_scan('1234567890')`));
  expect(!stu, 'a student cannot use the gate scan');

  // ---------- invariants ----------
  console.log('\ninvariants');
  const open = await q(`select student_id, count(*) from permits where status not in ('revoked','expired') group by 1 having count(*) > 1`);
  expect(open.length === 0, 'no student has two open requests');
  const logs = await q(`select count(*)::int n from permits p where not exists(select 1 from audit_log a where a.permit_id=p.id and a.to_status=p.status)`);
  expect(logs[0].n === 0, 'every current status has a matching log entry');
  T.sort((a, b) => a - b);
  console.log(`\nrequests: ${T.length}, median ${T[T.length >> 1]} ms, p95 ${T[Math.floor(T.length * .95)]} ms, max ${T[T.length - 1]} ms`);
  console.log('errors:', Object.keys(errs).length ? errs : 'none');
  console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL LOAD CHECKS PASSED');
  await db.end(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
