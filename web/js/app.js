// חוק יולי · האפליקציה לצוות וללומדים (התחברות עם Google)
import { sb, configured, ST, ROLE, DAYS, CHECKS, esc, fmt, dOnly, chip, face, daysView, parentMessage, waUrl, waPhone, shrink, toast, ask, errText } from './lib.js';
import { SCHOOL_DOMAIN } from './config.js';
import { parseImport, templateCsv } from './importer.js';
import { barcodeSvg, permitNumber } from './barcode.js';
import { scanCode, signal } from './scanner.js';

const $ = id => document.getElementById(id);
const app = $('app');
let W = null;   // { me, real, email }
let S = null;   // settings
let D = {};     // the data of the current screen
const ui = { tab: 'pending', logSid: '', gq: '', pq: '' };
let gateTimer = null, gateChan = null, gateSeq = 0, saveTimer = null, cardTimer = null, wakeLock = null;

const card = h => `<section class="card">${h}</section>`;
const empty = t => `<p class="empty">${t}</p>`;
const FLOW = ['draft', 'pending_mentor', 'pending_parent', 'pending_admin', 'active'];
const FLOW_L = ['טיוטה', 'חונך.ת', 'הורה', 'הנהלה', 'פעיל'];
const OPEN = ['pending_mentor', 'pending_parent', 'pending_admin', 'active', 'suspended'];

async function q(req) { const { data, error } = await req; if (error) throw error; return data; }
const rpc = (fn, args) => q(sb.rpc(fn, args));
const latestBy = permits => { const m = {}; for (const p of permits) if (!m[p.student_id] || p.created_at > m[p.student_id].created_at) m[p.student_id] = p; return m; };
const ddmmyyyy = iso => { const d = new Date(iso); return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`; };

async function signedUrls(paths) {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data, error } = await sb.storage.from('photos').createSignedUrls(list, 3600);
  if (error || !data) return {};
  return Object.fromEntries(data.filter(x => x.signedUrl).map(x => [x.path, x.signedUrl]));
}

/* ================= boot / auth ================= */
async function boot() {
  stopGate();
  if (!configured) { app.innerHTML = card(`<h2>צריך לחבר את Supabase</h2><p>ממלאים את הקובץ <code>js/config.js</code> לפי ההוראות בקובץ README.</p>`); return; }
  app.innerHTML = `<p class="loading">טוען…</p>`;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin();
  try {
    W = await rpc('link_me');
    S = await q(sb.from('settings').select('*').single()); S._loadedAt = Date.now();
  } catch (e) { app.innerHTML = card(`<p class="err">${esc(errText(e))}</p>`); return; }
  await renderTop();
  if (!W.me) return showNotRegistered();
  await route();
}

function showLogin() {
  $('userbox').innerHTML = ''; $('testbar').hidden = true;
  app.innerHTML = `<div class="center">${card(`<h2>כניסה לחוק יולי</h2><p>נכנסים עם חשבון ה-Google של בית הספר.</p>
<div class="row" style="justify-content:center"><button class="btn gbtn" data-act="login"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6C6.6 42.6 14.6 48 24 48z"/></svg>כניסה עם Google</button></div>
<p class="empty" style="font-size:14px">הורים לא צריכים להתחבר: הם מקבלים קישור אישי בוואטסאפ.</p>`)}</div>`;
}
function showNotRegistered() {
  app.innerHTML = `<div class="center">${card(`<h2>החשבון לא רשום</h2><p>החשבון <bdi dir="ltr">${esc(W.email)}</bdi> לא רשום במערכת חוק יולי.</p><p>אם זו טעות, פנו למנהל.ת המערכת של בית הספר.</p><div class="row" style="justify-content:center"><button class="btn" data-act="logout">יציאה מהחשבון</button></div>`)}</div>`;
}

async function renderTop() {
  const m = W.me, r = W.real;
  $('userbox').innerHTML = m ? `<span><b>${esc(m.full_name)}</b> · ${esc(ROLE[m.role])}</span><button class="linkbtn" data-act="logout">יציאה</button>` : `<button class="linkbtn" data-act="logout">יציאה</button>`;
  const tb = $('testbar');
  if (r?.role === 'sysadmin') {
    let list = [];
    try { list = await rpc('test_people'); } catch (e) { list = []; }
    const groups = Object.keys(ROLE).filter(k => k !== 'system').map(k => [k, list.filter(p => p.role === k)]).filter(([, l]) => l.length);
    const tests = TEST_ORDER.map(k => list.find(p => p.role === k && isTest(p))).filter(Boolean);
    const quick = tests.length ? `<div class="quick">${tests.map(p => `<button data-act="actAs" data-id="${p.id}" aria-pressed="${m && p.id === m.id}">${esc(ROLE[p.role])}</button>`).join('')}</div>` : '';
    tb.innerHTML = `<div><span>כניסה בתור</span><select id="actAs" aria-label="כניסה בתור"><option value="">עצמי (${esc(r.full_name)})</option>${groups.map(([k, l]) => `<optgroup label="${esc(ROLE[k])}">${l.map(p => `<option value="${p.id}" ${m && p.id === m.id && m.id !== r.id ? 'selected' : ''}>${esc(p.full_name)}</option>`).join('')}</optgroup>`).join('')}</select>${m && m.id !== r.id ? `<button class="linkbtn" data-act="backToMe">חזרה אליי</button>` : ''}${S.test_mode && S.sim_now ? `<span>· שעון בדיקה: ${fmt(S.sim_now)}</span>` : ''}</div>${quick}`;
    tb.hidden = false;
  } else tb.hidden = true;
}

async function route() {
  stopGate(); stopCard(); document.body.classList.remove('cardmode');
  app.innerHTML = `<p class="loading">טוען…</p>`;
  const v = { student: vStudent, mentor: vMentor, admin: vAdmin, gate: vGate, sysadmin: vSys, parent: vParentLogin }[W.me.role];
  try { await v(); } catch (e) { console.error(e); app.innerHTML = card(`<p class="err">${esc(errText(e))}</p><div class="row"><button class="btn" data-act="reload">ניסיון נוסף</button></div>`); }
}

/* ================= shared pieces ================= */
function steps(p) {
  const i = FLOW.indexOf(p.status); if (i < 0) return '';
  return `<ol class="steps" aria-label="שלבי הבקשה">${FLOW_L.map((l, k) => `<li class="${k < i || p.status === 'active' ? 'done' : k === i ? 'now' : ''}">${l}</li>`).join('')}</ol>`;
}
function round(p, logs) { const L = logs.filter(e => e.permit_id === p.id); let i = -1; L.forEach((e, k) => { if (e.to_status === 'draft') i = k; }); return L.slice(i + 1); }
function approvals(p, logs) {
  const R = round(p, logs), f = (a, b) => R.filter(e => e.from_status === a && e.to_status === b).pop();
  return `<ul class="appr">${[['חונך.ת', f('pending_mentor', 'pending_parent')], ['הורה', f('pending_parent', 'pending_admin')], ['הנהלה', f('pending_admin', 'active')]].map(([r, e]) => `<li class="${e ? 'yes' : ''}"><b>${r}:</b> ${e ? `${esc(e.actor_name)}, ${fmt(e.at)}${e.reason ? ` · ${esc(e.reason)}` : ''}` : 'עוד לא'}</li>`).join('')}</ul>`;
}
function timeline(p, logs) {
  const L = logs.filter(e => e.permit_id === p.id).slice().reverse();
  return `<details class="card"><summary>היסטוריית הבקשה (${L.length})</summary><ol class="tl">${L.map(e => `<li><span>${fmt(e.at)}</span>${e.from_status ? `${ST[e.from_status]} ← <b>${ST[e.to_status]}</b>` : '<b>הבקשה נוצרה</b>'} · ${esc(e.actor_name)} (${esc(ROLE[e.actor_role] || e.actor_role)})${e.reason && e.from_status ? `<q>${esc(e.reason)}</q>` : ''}</li>`).join('')}</ol></details>`;
}
function lastReason(p, logs) { return logs.filter(e => e.permit_id === p.id && e.to_status === p.status).pop(); }
function statusNote(p, logs, mentorName) {
  const r = lastReason(p, logs)?.reason;
  switch (p.status) {
    case 'pending_mentor': return `<div class="note"><p>הבקשה אצל ${esc(mentorName || 'החונך.ת')}.</p></div>`;
    case 'pending_parent': return `<div class="note"><p>החונך.ת אישר.ה. ההורים יקבלו קישור לאישור בוואטסאפ.</p></div>`;
    case 'pending_admin': return `<div class="note"><p>החונך.ת וההורה אישרו. נשאר רק אישור ההנהלה.</p></div>`;
    case 'active': return `<div class="note green"><p><b>ההיתר פעיל עד ${dOnly(p.expires)}.</b> יוצאים רק דרך השער ורק בימים ובשעות שאושרו.</p></div>`;
    case 'suspended': return `<div class="note orange"><p><b>ההיתר מושהה.</b> בזמן ההשהיה אי אפשר לצאת.</p>${r ? `<p>הסיבה: ${esc(r)}</p>` : ''}<p>כדאי לדבר על זה עם החונך.ת.</p></div>`;
    case 'revoked': return `<div class="note red"><p><b>הזכות לצאת לפי חוק יולי נשללה.</b></p>${r ? `<p>הסיבה: ${esc(r)}</p>` : ''}<p>אפשר לפנות לחונך.ת או להנהלה לשיחה.</p></div>`;
    case 'expired': return `<div class="note"><p>תוקף ההיתר הסתיים עם סוף שנת הלימודים.</p></div>`;
  }
  return '';
}
function reviewHead(s, p, url) {
  return `<div class="hero">${face(s, url, 'big')}<div><h3 style="margin:0">${esc(s.full_name)}</h3><p>כיתה ${esc(s.grade)} · ${chip(p.status)}</p></div></div><p class="lbl">מה יעשה.תעשה בזמן היציאה</p><p>${esc(p.plan)}</p><p class="lbl">ימי היציאה</p>${daysView(p.days, S)}`;
}
function parentRows(s, p) {
  const ps = D.guard.filter(x => x.student_id === s.id).map(x => D.parents.find(pp => pp.id === x.parent_id)).filter(Boolean);
  if (!ps.length) return `<p class="err">אין הורה רשום ללומד.ת הזה. פנו למנהל.ת המערכת.</p>`;
  const tel = pp => pp.phone ? `<bdi dir="ltr">${esc(pp.phone)}</bdi>` : 'אין מספר טלפון';
  if (ps.length === 1) {
    const pp = ps[0];
    return `<div class="par"><span><b>${esc(pp.full_name)}</b><br><small>${tel(pp)}</small></span><button class="btn wa" data-act="waMsg" data-pid="${p.id}" data-parents="${pp.id}">הכנת הודעה בוואטסאפ</button></div>`;
  }
  const anyPhone = ps.some(pp => pp.phone);
  return `<fieldset class="pars" data-pid="${p.id}"><legend>למי לשלוח?</legend>${ps.map(pp => `<label class="par tick"><input type="checkbox" data-par="${pp.id}" ${pp.phone || !anyPhone ? 'checked' : ''}><span><b>${esc(pp.full_name)}</b><br><small>${tel(pp)}</small></span></label>`).join('')}
<div class="row"><button class="btn wa" data-act="waMsg" data-pid="${p.id}">${parSendLabel(ps.filter(pp => pp.phone || !anyPhone).length, ps.length)}</button></div>
<p class="empty" style="font-size:14px;padding:0">מספיק שהורה אחד.ת יאשר.</p></fieldset>`;
}
const parSendLabel = (n, all) => n === 0 ? 'בחרו הורה' : n === all && all === 2 ? 'הכנת הודעה לשני ההורים' : n === all ? `הכנת הודעה ל-${n} ההורים` : 'הכנת הודעה להורה שנבחר.ה';

/* ================= student ================= */
async function vStudent() {
  const me = W.me;
  const permits = await q(sb.from('permits').select('*').eq('student_id', me.id).order('created_at'));
  const p = permits[permits.length - 1];
  const logs = p ? await q(sb.from('audit_log').select('*').eq('permit_id', p.id).order('id')) : [];
  const mentor = me.mentor_id ? (await q(sb.from('people').select('id,full_name').eq('id', me.mentor_id)))[0] : null;
  const urls = await signedUrls([p?.photo_path]);
  D = { p, logs, mentor, urls };
  const url = p?.photo_path ? urls[p.photo_path] : '';
  let h = card(`<div class="hero">${face(me, url, 'big')}<div><h2>${esc(me.full_name)}</h2><p>כיתה ${esc(me.grade || '')}${mentor ? ` · חונך.ת: ${esc(mentor.full_name)}` : ''}</p>${p ? `<p style="margin-top:6px">${chip(p.status)}</p>` : ''}</div></div>`);
  const eligible = (S.eligible_grades || []).includes(me.grade);
  const canNew = !p || p.status === 'expired';
  let main;
  if (canNew && !eligible) {
    main = card(`<h3>חוק יולי מיועד לחטיבה</h3><p>הזכות לצאת לפי חוק יולי פתוחה ללומדות וללומדים בשכבות ${esc((S.eligible_grades || []).join(', '))}.</p>`);
  } else if (canNew) {
    main = card(`<h3>${p ? 'אפשר להגיש בקשה חדשה' : 'עוד אין לך בקשה השנה'}</h3><p>חוק יולי מאפשר לצאת מבית הספר לפני סוף היום, בשעות שאין לך בהן שיעורים, באישור החונך.ת, ההורה וההנהלה. זו זכות שמותנית בחובות, ואפשר להשהות או לשלול אותה.</p><div class="row"><button class="btn pri" data-act="newReq">פתיחת בקשה חדשה</button></div>`);
  } else if (p.status === 'draft') {
    const back = lastReason(p, logs); const returned = back && back.from_status;
    const opts = [['', 'בלי יציאה'], ...(S.exit_times || []).map((t, i) => [t, `<bdi dir="ltr">${esc(t)}</bdi><small>${esc((S.exit_labels || [])[i] || '')}</small>`])];
    main = card(`${steps(p)}<h3>הבקשה שלי</h3>
${returned ? `<div class="note orange"><p><b>הבקשה חזרה אליך לתיקון</b> (${esc(back.actor_name)}):</p><p>${esc(back.reason)}</p></div>` : ''}
<label class="lbl" for="f-plan">מה אעשה בזמן היציאה?</label>
<textarea id="f-plan" rows="3" maxlength="1000" placeholder="לדוגמה: אימון, חוג, התנדבות או לימוד עצמאי">${esc(p.plan)}</textarea>
<p class="lbl">באילו ימים ובאיזו שעה אצא?</p>
<div class="pick">${(S.exit_days || []).map(d => `<fieldset><legend>יום ${DAYS[d]}</legend><div class="seg">${opts.map(([v, l]) => `<label><input type="radio" name="d-${d}" value="${esc(v)}" data-day="${d}" ${(p.days?.[d] || '') === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></fieldset>`).join('')}</div>
<p class="empty" style="font-size:14px">ביום שלישי אין חוק יולי, וביום שישי אין לימודים.</p>
<p class="lbl">תמונה לזיהוי בשער</p>
<div class="photo">${url ? `<img src="${esc(url)}" alt="התמונה שהעלית">` : `<div class="ph">עוד אין תמונה</div>`}
<div class="row" style="margin:0"><label class="btn" for="f-cam">צילום במצלמה</label><input class="vh" id="f-cam" type="file" accept="image/*" capture="user"><label class="btn" for="f-gal">בחירה מהגלריה</label><input class="vh" id="f-gal" type="file" accept="image/*"></div></div>
<label class="tick" style="margin-top:12px"><input type="checkbox" id="f-ok" ${p.agree ? 'checked' : ''}> <span>קראתי את חוק יולי. אני יודע.ת שזו זכות שמותנית בחובות, ושאפשר להשהות או לשלול אותה.</span></label>
<div class="row"><button class="btn pri" data-act="submit" data-pid="${p.id}">שליחה לחונך.ת</button></div>
<p class="empty" style="font-size:14px" id="saveState">הטיוטה נשמרת אוטומטית.</p>`);
  } else if (['active', 'suspended', 'revoked'].includes(p.status)) {
    app.innerHTML = julyCard(me, p, url, mentor, logs)
      + `<details class="card more"><summary>פרטים נוספים</summary><p class="lbl">מה אעשה בזמן היציאה</p><p>${esc(p.plan)}</p>${statusNote(p, logs, mentor?.full_name)}</details>` + timeline(p, logs);
    startCard(p);
    return;
  } else {
    main = card(`${steps(p)}${statusNote(p, logs, mentor?.full_name)}<p class="lbl">מה אעשה בזמן היציאה</p><p>${esc(p.plan)}</p><p class="lbl">ימי היציאה</p>${daysView(p.days, S)}<p class="lbl">אישורים</p>${approvals(p, logs)}`);
  }
  app.innerHTML = h + main + (p ? timeline(p, logs) : '');
}

/* ---------- כרטיס חוק יולי (להצגה לשומר.ת) ---------- */
const simOffset = () => S.test_mode && S.sim_now ? new Date(S.sim_now).getTime() - (S._loadedAt || Date.now()) : 0;
const nowIL = () => {
  const t = new Date(Date.now() + simOffset());
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', day: 'numeric', month: 'numeric', year: 'numeric', hourCycle: 'h23' }).formatToParts(t).map(x => [x.type, x.value]));
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
  return { wd, hm: `${parts.hour}:${parts.minute}`, clock: `${parts.hour}:${parts.minute}:${parts.second}`, date: `${parts.day}.${parts.month}.${parts.year}` };
};
function todayLine(p) {
  const n = nowIL(), t = p.days?.[n.wd];
  if (p.status !== 'active') return { cls: 'no', big: p.status === 'suspended' ? 'ההיתר מושהה' : 'ההיתר נשלל', small: 'אסור לצאת לפי חוק יולי' };
  if (!(S.exit_days || []).includes(n.wd)) return { cls: 'no', big: `היום יום ${DAYS[n.wd]}`, small: n.wd === 2 ? 'ביום שלישי אין חוק יולי' : 'אין יציאה לפי חוק יולי היום' };
  if (!t) return { cls: 'no', big: `היום יום ${DAYS[n.wd]}`, small: 'לא נבחרה יציאה ביום הזה' };
  const lbl = (S.exit_labels || [])[(S.exit_times || []).indexOf(t)] || '';
  return n.hm >= t ? { cls: 'yes', big: 'מותר לצאת עכשיו', small: `היום יום ${DAYS[n.wd]} · מ-${t} (${lbl})` }
                   : { cls: 'wait', big: `היום אפשר לצאת מ-${t}`, small: `יום ${DAYS[n.wd]} · ${lbl} · עוד לא הגיעה השעה` };
}
function julyCard(me, p, url, mentor, logs) {
  const st = { active: ['ok', '✓', 'היתר חוק יולי פעיל'], suspended: ['warn', '!', 'ההיתר מושהה'], revoked: ['bad', '✕', 'ההיתר נשלל'] }[p.status];
  const td = todayLine(p);
  return `<section class="jcard s-${st[0]}" id="jcard" aria-labelledby="jcName">
<div class="jc-top"><img src="logo-mark.png" alt=""><div><b>בית הספר הדמוקרטי הוד השרון</b><span>כרטיס חוק יולי · תשפ״ז</span></div></div>
<div class="jc-id">${face(me, url, 'jc-face')}<div><h2 id="jcName">${esc(me.full_name)}</h2><p>כיתה ${esc(me.grade || '')}</p>${mentor ? `<p>חונך.ת: ${esc(mentor.full_name)}</p>` : ''}</div></div>
<div class="jc-status" role="status"><span class="jc-ic" aria-hidden="true">${st[1]}</span><span>${st[2]}</span></div>
<div class="jc-today ${td.cls}" id="jcToday"><b>${esc(td.big)}</b><span>${esc(td.small)}</span></div>
<p class="jc-h">ימי היציאה</p>
<ul class="jc-days">${[0, 1, 2, 3, 4].map(d => { if (!(S.exit_days || []).includes(d)) return `<li class="off"><b>${DAYS[d]}</b><span>אין חוק יולי</span></li>`; const t = p.days?.[d]; const l = (S.exit_labels || [])[(S.exit_times || []).indexOf(t)] || ''; return `<li class="${t ? 'yes' : ''}"><b>${DAYS[d]}</b><span>${t ? `<bdi dir="ltr">${esc(t)}</bdi> <small>${esc(l)}</small>` : 'בלי יציאה'}</span></li>`; }).join('')}</ul>
<dl class="jc-facts"><div><dt>בתוקף עד</dt><dd>${dOnly(p.expires)}</dd></div></dl>
<div class="jc-bc">${barcodeSvg(permitNumber(p.id), { label: 'ברקוד היתר ' + permitNumber(p.id) })}<span dir="ltr">${permitNumber(p.id).replace(/(\d{5})(\d{5})/, '$1 $2')}</span></div>
<p class="jc-h">אישורים</p>${approvals(p, logs)}
<div class="jc-live"><span class="dot" aria-hidden="true"></span><span>כרטיס חי · <bdi dir="ltr" id="jcClock">${nowIL().clock}</bdi> · ${nowIL().date}</span></div>
<p class="jc-note">השעון זז כל שנייה: כך רואים שזה לא צילום מסך. הסטטוס נבדק מחדש כל דקה.</p>
<div class="row jc-btns"><button class="btn pri" data-act="cardFull">הצגה לשומר.ת במסך מלא</button><button class="btn" data-act="cardExit" hidden>סגירת מסך מלא</button></div>
</section>`;
}
function startCard(p) {
  let n = 0;
  cardTimer = setInterval(async () => {
    const c = $('jcClock'); if (!c) return stopCard();
    const t = nowIL(); c.textContent = t.clock;
    const td = todayLine(p), el = $('jcToday');
    el.className = 'jc-today ' + td.cls; el.innerHTML = `<b>${esc(td.big)}</b><span>${esc(td.small)}</span>`;
    if (++n % 60 === 0) {   // בדיקת סטטוס מחדש
      try { const r = (await q(sb.from('permits').select('status').eq('id', p.id)))[0]; if (r && r.status !== p.status) { const full = document.body.classList.contains('cardmode'); await route(); if (full) A.cardFull(); } } catch (e) { /* אין רשת: ממשיכים להציג */ }
    }
  }, 1000);
}
function stopCard() { if (cardTimer) clearInterval(cardTimer); cardTimer = null; }
async function saveDraft(patch) {
  const st = $('saveState'); if (st) st.textContent = 'שומר…';
  try {
    const rows = await q(sb.from('permits').update(patch).eq('id', D.p.id).select());
    if (!rows.length) throw new Error('אי אפשר לשנות את הבקשה עכשיו');
    Object.assign(D.p, rows[0]);
    if (st) st.textContent = 'נשמר.';
  } catch (e) { if (st) st.textContent = ''; toast(errText(e)); }
}
async function uploadPhoto(file) {
  toast('מעלה תמונה…');
  try {
    let blob;
    try { blob = await shrink(file); } catch (e) { return toast('לא הצלחנו לקרוא את התמונה. אפשר לצלם במצלמה או לבחור תמונה אחרת.'); }
    const rnd = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
    const path = `${W.me.id}/${rnd}.jpg`;
    const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    await saveDraft({ photo_path: path });
    toast('התמונה נשמרה'); await route();
  } catch (e) { toast('לא הצלחנו להעלות את התמונה: ' + errText(e)); }
}

/* ================= mentor ================= */
async function vMentor() {
  const me = W.me;
  const kids = await q(sb.from('people').select('*').eq('mentor_id', me.id).eq('active', true).order('full_name'));
  const ids = kids.map(k => k.id);
  const permits = ids.length ? await q(sb.from('permits').select('*').in('student_id', ids)) : [];
  const L = latestBy(permits);
  const open = Object.values(L).filter(p => ['pending_mentor', 'pending_parent'].includes(p.status));
  const logs = open.length ? await q(sb.from('audit_log').select('*').in('permit_id', open.map(p => p.id)).order('id')) : [];
  const guard = ids.length ? await q(sb.from('guardians').select('*').in('student_id', ids)) : [];
  const parents = guard.length ? await q(sb.from('people').select('id,full_name,phone').in('id', guard.map(x => x.parent_id))) : [];
  const urls = await signedUrls(Object.values(L).map(p => p.photo_path));
  D = { kids, L, logs, guard, parents, urls, mentors: [me] };
  const ph = p => urls[p?.photo_path];
  const pm = kids.filter(s => L[s.id]?.status === 'pending_mentor');
  const pp = kids.filter(s => L[s.id]?.status === 'pending_parent');
  const rev = pm.map(s => {
    const p = L[s.id], all = CHECKS.every((_, i) => p.checks?.[i] === true);
    return card(`${reviewHead(s, p, ph(p))}<fieldset><legend>רשימת בדיקה של החונך.ת</legend>${CHECKS.map((c, i) => `<label class="tick"><input type="checkbox" data-chk="${i}" data-pid="${p.id}" ${p.checks?.[i] === true ? 'checked' : ''}> <span>${c}</span></label>`).join('')}</fieldset>
<div class="row"><button class="btn go" data-act="to" data-to="pending_parent" data-pid="${p.id}" ${all ? '' : 'disabled'}>אישור והעברה להורה</button><button class="btn" data-act="back" data-pid="${p.id}">החזרה ללומד.ת</button></div>${all ? '' : '<p class="empty" style="font-size:14px">אפשר לאשר אחרי שכל הסעיפים מסומנים.</p>'}`);
  }).join('');
  const send = pp.map(s => { const p = L[s.id]; return card(`<div class="hero">${face(s, ph(p))}<div><h3 style="margin:0">${esc(s.full_name)}</h3><p>${chip(p.status)}</p></div></div><p class="lbl">שליחת קישור אישור להורה</p>${parentRows(s, p)}`); }).join('');
  app.innerHTML = card(`<div class="hero">${face(me, '', 'big')}<div><h2>${esc(me.full_name)}</h2><p>חונך.ת של ${kids.length} לומדות ולומדים</p></div></div>`)
    + `<h2 style="margin:8px 0 0">ממתינים לאישור שלך (${pm.length})</h2>` + (rev || card(empty('אין כרגע בקשות שממתינות לך.')))
    + (pp.length ? `<h2 style="margin:8px 0 0">ממתינים להורה (${pp.length})</h2>` + send : '')
    + card(`<h3>החניכות והחניכים שלי</h3>${kids.length ? `<ul class="list">${kids.map(s => { const p = L[s.id]; return `<li>${face(s, ph(p), 'sm')}<span class="nm"><b>${esc(s.full_name)}</b><small>כיתה ${esc(s.grade || '')}</small></span>${chip(p ? p.status : 'none')}</li>`; }).join('')}</ul>` : empty('עוד לא שויכו אליך לומדות ולומדים.')}`);
}

/* ================= admin ================= */
async function vAdmin() {
  const tab = ui.tab;
  const students = await q(sb.from('people').select('*').eq('role', 'student').eq('active', true).order('full_name'));
  const mentors = await q(sb.from('people').select('id,full_name').eq('role', 'mentor'));
  const permits = await q(sb.from('permits').select('*'));
  const L = latestBy(permits);
  const pend = students.filter(s => L[s.id]?.status === 'pending_admin');
  const ppar = students.filter(s => L[s.id]?.status === 'pending_parent');
  const tabs = `<div class="tabs" role="tablist">${[['pending', `ממתינים להנהלה (${pend.length})`], ['parent', `ממתינים להורה (${ppar.length})`], ['all', 'כל ההיתרים'], ['log', 'יומן פעולות']].map(([k, l]) => `<button role="tab" data-act="tab" data-tab="${k}" aria-selected="${k === tab}">${l}</button>`).join('')}</div>`;
  const head = card(`<div class="hero">${face(W.me, '', 'big')}<div><h2>הנהלה</h2><p>${esc(W.me.full_name)}</p></div></div>`);
  const mName = id => mentors.find(m => m.id === id)?.full_name || '';
  let body = '';
  if (tab === 'log') { body = await logCard(students); }
  else {
    const show = tab === 'pending' ? pend : tab === 'parent' ? ppar : students;
    const ps = show.map(s => L[s.id]).filter(Boolean);
    const logs = (tab !== 'all' && ps.length) ? await q(sb.from('audit_log').select('*').in('permit_id', ps.map(p => p.id)).order('id')) : [];
    const guard = tab === 'parent' && show.length ? await q(sb.from('guardians').select('*').in('student_id', show.map(s => s.id))) : [];
    const parents = guard.length ? await q(sb.from('people').select('id,full_name,phone').in('id', guard.map(x => x.parent_id))) : [];
    const urls = await signedUrls(ps.map(p => p.photo_path));
    D = { students, L, logs, guard, parents, urls, mentors };
    const ph = p => urls[p?.photo_path];
    if (tab === 'pending') {
      body = pend.map(s => { const p = L[s.id]; return card(`${reviewHead(s, p, ph(p))}<p class="lbl">אישורים</p>${approvals(p, logs)}<div class="row"><button class="btn go" data-act="to" data-to="active" data-pid="${p.id}">אישור סופי: ההיתר פעיל</button><button class="btn" data-act="back" data-pid="${p.id}">החזרה ללומד.ת</button></div>`); }).join('') || card(empty('אין בקשות שממתינות להנהלה.'));
    } else if (tab === 'parent') {
      body = ppar.map(s => { const p = L[s.id]; return card(`${reviewHead(s, p, ph(p))}<p class="lbl">אישורים</p>${approvals(p, logs)}<p class="lbl">שליחה חוזרת להורה</p>${parentRows(s, p)}<div class="row"><button class="btn" data-act="phoneOk" data-pid="${p.id}">ההורה אישר.ה בטלפון</button><button class="btn" data-act="back" data-pid="${p.id}">החזרה ללומד.ת</button></div>`); }).join('') || card(empty('אין בקשות שממתינות להורה.'));
    } else {
      const order = ['active', 'suspended', 'pending_admin', 'pending_parent', 'pending_mentor', 'draft', 'revoked', 'expired', 'none'];
      const rows = students.map(s => ({ s, p: L[s.id] })).sort((x, y) => order.indexOf(x.p?.status || 'none') - order.indexOf(y.p?.status || 'none'));
      body = card(`<h3>כל ההיתרים</h3><ul class="list">${rows.map(({ s, p }) => {
        const st = p ? p.status : 'none'; const b = [];
        if (st === 'active') b.push(`<button class="btn warnb" data-act="suspend" data-pid="${p.id}">השהיה</button>`);
        if (st === 'suspended') b.push(`<button class="btn go" data-act="resume" data-pid="${p.id}">חידוש</button>`);
        if (OPEN.includes(st)) b.push(`<button class="btn danger" data-act="revoke" data-pid="${p.id}">שלילה</button>`);
        return `<li>${face(s, ph(p), 'sm')}<span class="nm"><b>${esc(s.full_name)}</b><small>כיתה ${esc(s.grade || '')} · חונך.ת: ${esc(mName(s.mentor_id))}</small></span>${chip(st)}<span class="act">${b.join('')}</span></li>`;
      }).join('')}</ul>`);
    }
  }
  app.innerHTML = head + tabs + body;
}

async function logCard(students) {
  let req = sb.from('audit_log').select('*').order('id', { ascending: false }).limit(500);
  if (ui.logSid) req = req.eq('student_id', ui.logSid);
  const L = await q(req);
  const name = id => students.find(s => s.id === id)?.full_name || '';
  const open = W.me.role === 'admin' || ui.logSid ? ' open' : '';
  return `<details class="card"${open}><summary>יומן פעולות</summary><p class="empty">כל שינוי סטטוס נרשם כאן: מי, מתי ולמה. אי אפשר למחוק או לשנות רשומות.</p>
<div class="search"><label class="lbl" for="logS">סינון לפי לומד.ת</label><select id="logS"><option value="">כולם</option>${students.map(s => `<option value="${s.id}" ${s.id === ui.logSid ? 'selected' : ''}>${esc(s.full_name)}</option>`).join('')}</select></div>
<table class="stack" style="margin-top:12px"><thead><tr><th>מתי</th><th>לומד.ת</th><th>שינוי</th><th>מי</th><th>למה</th></tr></thead><tbody>${L.map(e => `<tr><td class="t">${fmt(e.at)}</td><td>${esc(name(e.student_id))}</td><td>${e.from_status ? `${ST[e.from_status]} ← <b>${ST[e.to_status]}</b>` : '<b>נוצרה בקשה</b>'}</td><td>${esc(e.actor_name)} (${esc(ROLE[e.actor_role] || e.actor_role)})${e.real_user && !['seed', 'system'].includes(e.real_user) && e.actor_role !== 'parent' ? `<br><small><bdi dir="ltr">${esc(e.real_user)}</bdi></small>` : ''}</td><td>${e.from_status ? esc(e.reason) : ''}</td></tr>`).join('')}</tbody></table>${L.length ? '' : empty('אין רשומות.')}</details>`;
}

/* ================= gate ================= */
async function vGate() {
  app.innerHTML = `<section class="gate card"><div class="gclock"><span id="gNow"></span><small id="gSim"></small></div>
<button class="btn pri scanbtn" data-act="gscan"><svg aria-hidden="true" width="34" height="24" viewBox="0 0 34 24" fill="currentColor"><rect x="0" width="3" height="24"/><rect x="5" width="1.5" height="24"/><rect x="8.5" width="4" height="24"/><rect x="14.5" width="1.5" height="24"/><rect x="18" width="3" height="24"/><rect x="23" width="1.5" height="24"/><rect x="26.5" width="4" height="24"/><rect x="32" width="2" height="24"/></svg> סריקת ברקוד</button>
<label for="gq" class="vh">חיפוש לפי שם או מספר היתר</label><input id="gq" type="search" placeholder="חיפוש לפי שם או מספר היתר" autocomplete="off" enterkeyhint="search" value="${esc(ui.gq)}">
<div id="gres" class="res" aria-live="polite"><p class="loading">טוען…</p></div></section>
<section class="card"><h3 id="gExT">יצאו היום</h3><div id="gEx"></div></section>`;
  await gateUpdate();
  gateTimer = setInterval(gateUpdate, 30000);
  gateChan = sb.channel('gate-pulse').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pulse' }, () => gateUpdate()).subscribe();
}
function stopGate() { if (gateTimer) clearInterval(gateTimer); gateTimer = null; if (gateChan) sb.removeChannel(gateChan); gateChan = null; }
async function gateUpdate() {
  if (!$('gres')) return;
  const seq = ++gateSeq, qq = ui.gq.trim(), code = qq.replace(/[\s-]/g, '');
  const isCode = /^\d{10}$/.test(code);
  let rows, exits = [];
  try {
    rows = isCode ? await rpc('gate_scan', { p_code: code }) : qq ? await rpc('gate_find', { p_q: qq }) : await rpc('gate_now', { p_q: null });
    exits = await rpc('gate_exits_today').catch(() => []);
  } catch (e) { if ($('gres')) $('gres').innerHTML = `<p class="err">${esc(errText(e))}</p>`; return; }
  const urls = await signedUrls(rows.map(r => r.photo_path));
  if (seq !== gateSeq || !$('gres')) return;
  const t = S.test_mode && S.sim_now ? new Date(S.sim_now) : new Date();
  $('gNow').textContent = t.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', hour: '2-digit', minute: '2-digit' });
  $('gSim').textContent = S.test_mode && S.sim_now ? 'שעון בדיקה' : '';
  const f = r => face({ id: r.student_id, full_name: r.full_name }, urls[r.photo_path]);
  const hhmm = iso => new Date(iso).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  const big = r => `<div class="gc ${r.ok ? 'ok' : 'no'}">${f(r)}<div><div class="verdict">${r.ok ? '✓ רשאי.ת לצאת' : '✕ לא רשאי.ת לצאת'}</div><h3>${esc(r.full_name)}${r.grade ? ` <small>${esc(r.grade)}</small>` : ''}</h3><p>${esc(r.why)}</p>
${r.exited_at ? `<p class="gx">כבר נרשמה יציאה היום ב-<bdi dir="ltr">${hhmm(r.exited_at)}</bdi></p>` : ''}
${r.ok && r.permit_id ? `<button class="btn go gexit" data-act="gexit" data-pid="${r.permit_id}" data-how="${isCode ? 'scan' : 'search'}">${r.exited_at ? 'רישום יציאה נוספת' : 'רישום יציאה'}</button>` : ''}</div></div>`;
  if (isCode) {
    $('gres').innerHTML = (rows.length ? big(rows[0]) : `<div class="gc no"><div><div class="verdict">✕ ברקוד לא מוכר</div><p>אין היתר עם המספר <bdi dir="ltr">${esc(code)}</bdi>. אפשר לחפש לפי שם.</p></div></div>`) + `<div class="row"><button class="btn" data-act="gclear">ניקוי וסריקה הבאה</button></div>`;
    if (ui.beep) { signal(!!rows[0]?.ok); ui.beep = false; }
    if (document.activeElement === $('gq')) $('gq').select();   // סורק חיצוני: הסריקה הבאה מחליפה את המספר
  } else if (qq) {
    $('gres').innerHTML = rows.map(big).join('') || `<p class="empty" style="font-size:20px">לא נמצא.ה לומד.ת בשם הזה.</p>`;
  } else {
    $('gres').innerHTML = `<h2 style="margin:6px 0 0">רשאים לצאת עכשיו (${rows.length})</h2>` + (rows.length ? `<div class="mini">${rows.map(r => `<button data-act="gpick" data-name="${esc(r.full_name)}">${f(r)}<b>${esc(r.full_name)}</b><small>${esc(r.why)}</small></button>`).join('')}</div>` : empty('אין כרגע מי שרשאי.ת לצאת.'));
  }
  $('gExT').textContent = `יצאו היום (${exits.length})`;
  $('gEx').innerHTML = exits.length ? `<ul class="list exits">${exits.map(e => `<li><bdi dir="ltr" class="tm">${hhmm(e.at)}</bdi><span class="nm"><b>${esc(e.full_name)}</b><small>${esc(e.grade || '')} · ${e.how === 'scan' ? 'בסריקה' : 'בחיפוש'} · ${esc(e.by_name)}</small></span></li>`).join('')}</ul>` : empty('עוד לא נרשמו יציאות היום.');
}

/* ================= sysadmin ================= */
async function vSys() {
  const people = await q(sb.from('people').select('*').order('role').order('full_name'));
  const guard = await q(sb.from('guardians').select('*'));
  D = { people, guard };
  const students = people.filter(p => p.role === 'student');
  const qq = ui.pq.trim();
  const shown = people.filter(p => !qq || p.full_name.includes(qq) || (p.email || '').includes(qq));
  const name = id => people.find(p => p.id === id)?.full_name || '';
  const simLocal = S.sim_now ? new Date(new Date(S.sim_now).getTime() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : '';
  app.innerHTML = card(`<div class="hero">${face(W.me, '', 'big')}<div><h2>מנהל.ת מערכת</h2><p>${esc(W.me.full_name)}</p></div></div>`) + `<div class="grid2">`
    + card(`<h3>הגדרות</h3><div class="form">
<label class="lbl" for="sYear">סוף שנת הלימודים (כל האישורים פגים בסוף היום הזה)</label><input type="date" id="sYear" value="${esc(S.year_end)}">
<label class="lbl" for="sLink">תוקף קישור להורה (ימים)</label><input type="text" inputmode="numeric" id="sLink" value="${esc(S.link_days)}">
<label class="tick" style="margin-top:10px"><input type="checkbox" id="sTest" ${S.test_mode ? 'checked' : ''}> <span>שעון בדיקה פעיל (לבדיקות בלבד: המערכת תתנהג כאילו עכשיו השעה שבשדה למטה)</span></label>
<label class="lbl" for="sSim">שעון בדיקה (ריק = השעה האמיתית)</label><input type="datetime-local" id="sSim" value="${esc(simLocal)}">
<div class="row"><button class="btn pri" data-act="saveSettings">שמירה</button></div></div>`)
    + card(`<h3>משתמשים (${people.length})</h3><div class="row" style="margin-top:0"><input type="search" id="pq" class="search" placeholder="חיפוש שם או מייל" value="${esc(ui.pq)}" aria-label="חיפוש משתמשים"><button class="btn pri" data-act="editPerson" data-id="">הוספת משתמש.ת</button></div>
<ul class="list" style="margin-top:8px;max-height:70vh;overflow-y:auto">${shown.slice(0, 300).map(p => `<li>${face(p, '', 'sm')}<span class="nm"><b>${esc(p.full_name)}${p.active ? '' : ' (לא פעיל.ה)'}</b><small>${esc(ROLE[p.role])}${p.email ? ` · <bdi dir="ltr">${esc(p.email)}</bdi>` : ''}${p.role === 'student' ? ` · כיתה ${esc(p.grade || '?')} · חונך.ת: ${esc(name(p.mentor_id) || 'אין')} · הורים: ${esc(guard.filter(g => g.student_id === p.id).map(g => name(g.parent_id)).join(', ') || 'אין')}` : ''}${p.role === 'parent' && p.phone ? ` · <bdi dir="ltr">${esc(p.phone)}</bdi>` : ''}</small></span><button class="btn" data-act="editPerson" data-id="${p.id}">עריכה</button></li>`).join('')}</ul>`)
    + `</div>` + testCard(people) + importCard() + await logCard(students);
}

/* ---------- אנשי בדיקה ---------- */
const TEST_ORDER = ['student', 'mentor', 'parent', 'admin', 'gate'];
const isTest = p => / \(בדיקה\)$/.test(p.full_name);
function testCard(people) {
  const t = people.filter(isTest);
  return card(`<h3>בדיקת כל התהליך</h3>
<p>אפשר ליצור "אנשי בדיקה": לומד.ת, חונך.ת, הורה, הנהלה ושער. איתם עוברים על כל השלבים בלי לגעת באנשים אמיתיים. בסוף מוחקים אותם, יחד עם הבקשות והיומן שנוצרו להם.</p>
${t.length ? `<div class="row">${TEST_ORDER.map(r => t.find(p => p.role === r)).filter(Boolean).map(p => `<button class="btn" data-act="actAs" data-id="${p.id}">כניסה בתור ${esc(ROLE[p.role])}</button>`).join('')}</div>
<div class="row"><button class="btn danger" data-act="delTest">מחיקת אנשי הבדיקה</button></div>` : `<div class="row"><button class="btn pri" data-act="mkTest">יצירת אנשי בדיקה</button></div>`}`);
}

/* ---------- ייבוא מגיליון ---------- */
let imp = null;   // { rows, problems, text }
function importCard() {
  const bad = imp ? imp.problems.filter(x => !x.warn) : [], warn = imp ? imp.problems.filter(x => x.warn) : [];
  const cnt = r => imp.rows.filter(x => x.role === r).length;
  const known = new Set(D.people.map(p => (p.email || '').toLowerCase()));
  const nNew = imp ? imp.rows.filter(x => !known.has(x.email)).length : 0;
  const list = (a, cls) => `<ul class="${cls}">${a.slice(0, 50).map(x => `<li>שורה ${x.row}: ${esc(x.msg)}</li>`).join('')}${a.length > 50 ? `<li>ועוד ${a.length - 50}…</li>` : ''}</ul>`;
  return card(`<h3>ייבוא משתמשים מגיליון</h3>
<p>1. מורידים את התבנית, פותחים אותה ב-Google Sheets וממלאים שורה לכל אדם: צוות (תפקיד <b>חונך.ת</b>, <b>הנהלה</b> או <b>שער</b>) ולומדים (תפקיד <b>לומד.ת</b>, עם כיתה, מייל החונך.ת ועד שני הורים עם טלפון).<br>
2. מסמנים בגיליון את כל הטבלה כולל הכותרות (Ctrl+A), מעתיקים (Ctrl+C) ומדביקים כאן. אפשר גם לבחור קובץ CSV.<br>
3. לוחצים "בדיקה", עוברים על התוצאה ורק אז "ייבוא". מי שכבר קיים.ת (לפי המייל) מתעדכן.ת, לא נוצר.ת פעמיים.</p>
<div class="row"><button class="btn" data-act="impTemplate">הורדת תבנית</button><label class="btn">בחירת קובץ CSV<input type="file" id="impFile" accept=".csv,.tsv,.txt,text/csv" hidden></label></div>
<textarea id="impText" rows="6" dir="auto" placeholder="הדביקו כאן את הטבלה מהגיליון" aria-label="טבלת משתמשים">${esc(imp?.text || '')}</textarea>
<div class="row"><button class="btn pri" data-act="impCheck">בדיקה</button>${imp && imp.rows.length && !imp.done ? `<button class="btn go" data-act="impRun">ייבוא ${imp.rows.length} אנשים</button>` : ''}${imp ? `<button class="btn" data-act="impClear">ניקוי</button>` : ''}</div>
${imp && !imp.done ? `<p><b>נמצאו ${imp.rows.length} שורות תקינות:</b> ${cnt('student')} לומדים, ${cnt('mentor')} חונכים, ${cnt('admin')} הנהלה, ${cnt('gate')} שער · ${nNew} חדשים, ${imp.rows.length - nNew} יתעדכנו · ${imp.rows.reduce((a, x) => a + x.parents.length, 0)} הורים</p>` : ''}
${imp?.result ? `<p><b>הייבוא הסתיים:</b> ${imp.result.added} נוספו, ${imp.result.updated} עודכנו, ${imp.result.parents_added} הורים חדשים, ${imp.result.linked} שיוכי הורה-ילד.</p>` : ''}
${bad.length ? `<p class="err">שורות שלא ייובאו (${bad.length}):</p>${list(bad, 'err')}` : ''}
${warn.length ? `<p><b>לתשומת לב (${warn.length}):</b></p>${list(warn, '')}` : ''}`);
}

function personForm(p) {
  const mentors = D.people.filter(x => x.role === 'mentor');
  const parents = D.people.filter(x => x.role === 'parent');
  const mine = p ? D.guard.filter(g => g.student_id === p.id).map(g => g.parent_id) : [];
  const grades = ['ז׳', 'ח׳', 'ט׳', 'י׳', 'י״א', 'י״ב'];
  return `<div class="form">
<label class="lbl" for="pName">שם מלא</label><input type="text" id="pName" value="${esc(p?.full_name)}">
<label class="lbl" for="pRole">תפקיד</label><select id="pRole">${Object.entries(ROLE).filter(([k]) => k !== 'system').map(([k, l]) => `<option value="${k}" ${p?.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
<label class="lbl" for="pEmail">מייל Google להתחברות (לא חובה להורים)</label><input type="text" id="pEmail" dir="ltr" value="${esc(p?.email)}">
<div class="two"><div><label class="lbl" for="pGrade">כיתה (ללומדים)</label><select id="pGrade"><option value="">—</option>${grades.map(g => `<option ${p?.grade === g ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
<div><label class="lbl" for="pMentor">חונך.ת (ללומדים)</label><select id="pMentor"><option value="">—</option>${mentors.map(m => `<option value="${m.id}" ${p?.mentor_id === m.id ? 'selected' : ''}>${esc(m.full_name)}</option>`).join('')}</select></div></div>
<label class="lbl" for="pPhone">טלפון (להורים, לשליחת וואטסאפ)</label><input type="text" id="pPhone" dir="ltr" inputmode="tel" value="${esc(p?.phone)}">
<label class="tick"><input type="checkbox" id="pActive" ${!p || p.active ? 'checked' : ''}> <span>פעיל.ה</span></label>
${p?.role === 'student' ? `<p class="lbl">הורים</p>${mine.map(id => `<div class="par"><span>${esc(D.people.find(x => x.id === id)?.full_name)}</span><button type="button" class="btn" data-pact="unlink" data-parent="${id}">הסרה</button></div>`).join('') || empty('אין הורים משויכים.')}
<div class="row"><select id="pAddPar" aria-label="הוספת הורה"><option value="">הוספת הורה…</option>${parents.filter(x => !mine.includes(x.id)).map(x => `<option value="${x.id}">${esc(x.full_name)}</option>`).join('')}</select><button type="button" class="btn" data-pact="link">הוספה</button></div>` : ''}
</div>`;
}

/* ================= parent who signed in ================= */
async function vParentLogin() {
  const kids = await rpc('parent_home');
  const sys = W.real?.role === 'sysadmin';
  app.innerHTML = card(`<h2>שלום ${esc(W.me.full_name)}</h2><p>הורים לא צריכים להתחבר. כשיש בקשה לאישור, מגיע אליך קישור אישי בוואטסאפ, והאישור נעשה בדף שנפתח מהקישור.</p>`)
    + card(`<h3>הילדים שלי</h3>${kids.length ? `<ul class="list">${kids.map(k => `<li>${face({ id: k.student_id, full_name: k.student_name }, '', 'sm')}<span class="nm"><b>${esc(k.student_name)}</b><small>כיתה ${esc(k.grade || '?')}</small></span>${chip(k.status || 'none')}${sys && k.status === 'pending_parent' ? `<button class="btn pri" data-act="openParentPage" data-pid="${k.permit_id}">פתיחת דף האישור</button>` : ''}</li>`).join('')}</ul>` : empty('אין ילדים משויכים.')}
${sys ? '<p class="empty" style="font-size:14px">את כפתור "פתיחת דף האישור" רואה רק מנהל.ת מערכת. ההורה האמיתי.ת מגיע.ה לדף הזה מהקישור בוואטסאפ.</p>' : ''}`);
}

/* ================= parent link message ================= */
let msgQueue = [];
async function openMessage(pid, ids) {
  msgQueue = ids.map(id => ({ pid, id })); msgQueue.total = ids.length; msgQueue.n = 0;
  await nextMessage();
}
async function nextMessage() {
  const item = msgQueue.shift(); if (!item) return false;
  msgQueue.n++;
  const p = Object.values(D.L).find(x => x.id === item.pid);
  const s = (D.kids || D.students).find(x => x.id === p.student_id);
  const pp = D.parents.find(x => x.id === item.id);
  const mentor = D.mentors.find(m => m.id === s.mentor_id)?.full_name || 'החונך.ת';
  const r = (await rpc('create_parent_link', { p_permit: item.pid, p_parent: item.id }))[0];
  const link = new URL('parent.html', location.href).href + '#' + r.token;
  const text = parentMessage({ parent: pp.full_name, student: s.full_name, grade: s.grade, days: p.days, mentor, link, until: ddmmyyyy(r.expires_at), st: S });
  const phone = waPhone(pp.phone);
  const of = msgQueue.total > 1 ? `הודעה ${msgQueue.n} מתוך ${msgQueue.total}: ` : '';
  $('msgT').textContent = `${of}הודעה ל${pp.full_name}`;
  $('msgText').textContent = text;
  $('msgWa').hidden = !phone; if (phone) $('msgWa').href = waUrl(pp.phone, text);
  $('msgNoPhone').hidden = !!phone;
  const nx = msgQueue[0] && D.parents.find(x => x.id === msgQueue[0].id);
  $('msgNext').hidden = !nx; if (nx) $('msgNext').textContent = `הבא: הודעה ל${nx.full_name}`;
  $('msgOpen').hidden = W.real?.role !== 'sysadmin'; $('msgOpen').href = link;
  if (!$('msgDlg').open) $('msgDlg').showModal();
  return true;
}

/* ================= actions ================= */
async function to(pid, status, reason = '', msg = '') {
  try { await rpc('change_status', { p_permit: pid, p_to: status, p_reason: reason }); if (msg) toast(msg); }
  catch (e) { toast(errText(e)); }
  await route();
}
const A = {
  login() { sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: Object.assign({ prompt: 'select_account' }, SCHOOL_DOMAIN ? { hd: SCHOOL_DOMAIN } : {}) } }); },
  async logout() { await sb.auth.signOut(); W = null; boot(); },
  reload() { route(); },
  async actAs(b) { try { await rpc('set_acting_as', { p_person: b.dataset.id }); } catch (e) { toast(errText(e)); } ui.tab = 'pending'; boot(); },
  async mkTest() { try { await rpc('create_test_people'); toast('נוצרו אנשי בדיקה'); } catch (e) { toast(errText(e)); } boot(); },
  async delTest() {
    const r = await ask({ title: 'מחיקת אנשי הבדיקה', text: 'ימחקו כל אנשי הבדיקה, הבקשות שלהם והרישומים שלהם ביומן. אנשים אמיתיים לא ייפגעו.', ok: 'מחיקה', danger: true });
    if (r === null) return;
    try { await rpc('set_acting_as', { p_person: null }); await rpc('delete_test_people'); toast('אנשי הבדיקה נמחקו'); } catch (e) { toast(errText(e)); } boot();
  },
  async openParentPage(b) {
    try {
      const r = (await rpc('test_parent_link', { p_permit: b.dataset.pid, p_parent: W.me.id }))[0];
      location.href = new URL('parent.html', location.href).href + '#' + r.token;
    } catch (e) { toast(errText(e)); }
  },
  async cardFull() {
    document.body.classList.add('cardmode'); window.scrollTo(0, 0);
    document.querySelector('[data-act=cardExit]')?.removeAttribute('hidden');
    try { await document.documentElement.requestFullscreen?.(); } catch (e) { }
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (e) { }
  },
  cardExit() {
    document.body.classList.remove('cardmode');
    document.querySelector('[data-act=cardExit]')?.setAttribute('hidden', '');
    if (document.fullscreenElement) document.exitFullscreen?.();
    wakeLock?.release?.(); wakeLock = null;
  },
  async backToMe() { try { await rpc('set_acting_as', { p_person: null }); } catch (e) { toast(errText(e)); } ui.tab = 'pending'; boot(); },
  async newReq() { try { await rpc('create_permit'); } catch (e) { toast(errText(e)); } await route(); },
  async submit(b) {
    clearTimeout(saveTimer);
    await saveDraft({ plan: $('f-plan').value });
    await to(b.dataset.pid, 'pending_mentor', '', 'הבקשה נשלחה לחונך.ת');
  },
  to(b) { const m = { pending_parent: 'אושר. עכשיו אפשר לשלוח קישור להורה', active: 'ההיתר פעיל מעכשיו' }; return to(b.dataset.pid, b.dataset.to, '', m[b.dataset.to]); },
  async back(b) { const r = await ask({ title: 'החזרה ללומד.ת', text: 'הבקשה תחזור לטיוטה. הלומד.ת יראה.תראה את הסיבה, יוכל.תוכל לתקן ולשלוח שוב.', label: 'מה צריך לתקן? (חובה)', ok: 'החזרה', need: true }); if (r !== null) await to(b.dataset.pid, 'draft', r, 'הבקשה הוחזרה ללומד.ת'); },
  async phoneOk(b) { const r = await ask({ title: 'אישור הורה בטלפון', text: 'רק אם ההורה אישר.ה בשיחה. האישור יירשם ביומן על שמך.', label: 'עם מי דיברת ומתי? (חובה)', ok: 'רישום האישור', need: true }); if (r !== null) await to(b.dataset.pid, 'pending_admin', 'אישור הורה בטלפון: ' + r, 'נרשם. הבקשה עברה לאישור ההנהלה'); },
  async suspend(b) { const r = await ask({ title: 'השהיית ההיתר', text: 'ההשהיה נכנסת לתוקף מיד, והשער יראה אדום. אפשר לחדש את ההיתר בהמשך.', label: 'סיבת ההשהיה (חובה)', ok: 'השהיה', need: true }); if (r !== null) await to(b.dataset.pid, 'suspended', r, 'ההיתר הושהה'); },
  async resume(b) { const r = await ask({ title: 'חידוש ההיתר', text: 'ההיתר יחזור להיות פעיל מיד.', label: 'הערה (רשות)', ok: 'חידוש' }); if (r !== null) await to(b.dataset.pid, 'active', r, 'ההיתר חודש'); },
  async revoke(b) { const r = await ask({ title: 'שלילת חוק יולי', text: 'השלילה נכנסת לתוקף מיד, ומהרגע הזה השער יראה אדום. אי אפשר לבטל שלילה.', label: 'סיבת השלילה (חובה)', ok: 'שלילה', danger: true, need: true }); if (r !== null) await to(b.dataset.pid, 'revoked', r, 'הזכות נשללה'); },
  tab(b) { ui.tab = b.dataset.tab; route(); },
  gpick(b) { ui.gq = b.dataset.name; $('gq').value = ui.gq; gateUpdate(); },
  gclear() { ui.gq = ''; $('gq').value = ''; gateUpdate(); },
  async gexit(b) {
    b.disabled = true;
    try { await rpc('gate_log_exit', { p_permit: b.dataset.pid, p_how: b.dataset.how }); toast('היציאה נרשמה'); signal(true); }
    catch (e) { toast(errText(e)); signal(false); }
    if (b.dataset.how === 'scan') { ui.gq = ''; if ($('gq')) $('gq').value = ''; }
    gateUpdate();
  },
  async gscan(b, facing = 'environment') {
    const dlg = $('scanDlg'), ctl = new AbortController();
    $('scanErr').textContent = ''; dlg.showModal();
    const close = () => { ctl.abort(); dlg.close(); };
    $('scanClose').onclick = close; dlg.oncancel = e => { e.preventDefault(); close(); };
    const run = async () => {
      try {
        const code = await scanCode($('scanV'), { facing, signal: ctl.signal });
        if (!code) return;
        dlg.close(); ui.gq = code; ui.beep = true; if ($('gq')) $('gq').value = code; gateUpdate();
      } catch (e) { $('scanErr').textContent = e?.name === 'NotAllowedError' ? 'אין הרשאה למצלמה. צריך לאשר גישה למצלמה בדפדפן.' : 'לא הצלחתי לפתוח את המצלמה. אפשר להקליד את המספר שמתחת לברקוד.'; }
    };
    $('scanFlip').onclick = () => { ctl.abort(); dlg.close(); setTimeout(() => A.gscan(null, facing === 'environment' ? 'user' : 'environment'), 50); };
    run();
  },
  async waMsg(b) {
    const ids = b.dataset.parents ? [b.dataset.parents] : [...b.closest('.pars').querySelectorAll('input[data-par]:checked')].map(x => x.dataset.par);
    if (!ids.length) return toast('צריך לבחור לפחות הורה אחד.ת');
    try { await openMessage(b.dataset.pid, ids); } catch (e) { toast(errText(e)); }
  },
  async saveSettings() {
    const n = parseInt($('sLink').value, 10);
    if (!$('sYear').value) return toast('צריך תאריך סוף שנה');
    if (!(n >= 1 && n <= 60)) return toast('תוקף קישור: בין 1 ל-60 ימים');
    const sim = $('sSim').value ? new Date($('sSim').value).toISOString() : null;
    try { S = (await q(sb.from('settings').update({ year_end: $('sYear').value, link_days: n, test_mode: $('sTest').checked, sim_now: sim }).eq('id', 1).select()))[0]; S._loadedAt = Date.now(); toast('ההגדרות נשמרו'); } catch (e) { toast(errText(e)); }
    await renderTop(); await route();
  },
  impTemplate() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([templateCsv()], { type: 'text/csv;charset=utf-8' }));
    a.download = 'july-law-users.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  impCheck() {
    const text = $('impText').value;
    if (!text.trim()) return toast('קודם להדביק את הטבלה');
    imp = { text, ...parseImport(text, SCHOOL_DOMAIN) }; route();
  },
  impClear() { imp = null; route(); },
  async impRun(b) {
    b.disabled = true; b.textContent = 'מייבא…';
    try {
      const res = await rpc('import_people', { p_rows: imp.rows });
      imp = { text: '', rows: [], done: true, result: res, problems: [...imp.problems.filter(x => !x.warn), ...res.errors, ...res.warnings.map(w => ({ ...w, warn: true }))] };
      toast('הייבוא הסתיים');
    } catch (e) { toast(errText(e)); b.disabled = false; }
    await route();
  },
  editPerson(b) {
    const p = D.people.find(x => x.id === b.dataset.id) || null;
    $('pT').textContent = p ? `עריכה: ${p.full_name}` : 'משתמש.ת חדש.ה';
    $('pBody').innerHTML = personForm(p);
    $('pDlg').dataset.id = p?.id || '';
    $('pErr').textContent = '';
    $('pDlg').showModal();
  }
};

/* ================= events ================= */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled || b.dataset.busy) return;
  const r = A[b.dataset.act]?.(b);
  if (r && typeof r.then === 'function') {   // לחיצה כפולה: הכפתור נעול עד שהפעולה מסתיימת
    b.dataset.busy = '1'; b.setAttribute('aria-busy', 'true');
    try { await r; } finally { delete b.dataset.busy; b.removeAttribute('aria-busy'); }
  }
});
app.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'f-plan') { clearTimeout(saveTimer); const v = t.value; saveTimer = setTimeout(() => saveDraft({ plan: v }), 700); }
  if (t.id === 'gq') { ui.gq = t.value; if (/^\d{10}$/.test(t.value.replace(/[\s-]/g, ''))) ui.beep = true; clearTimeout(saveTimer); saveTimer = setTimeout(gateUpdate, 250); }
  if (t.id === 'pq') { ui.pq = t.value; clearTimeout(saveTimer); saveTimer = setTimeout(async () => { await route(); const el = $('pq'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 400); }
});
app.addEventListener('change', async e => {
  const t = e.target;
  if ((t.id === 'f-cam' || t.id === 'f-gal') && t.files[0]) return uploadPhoto(t.files[0]);
  if (t.id === 'f-ok') return saveDraft({ agree: t.checked });
  if (t.dataset.day !== undefined) {
    const days = { ...(D.p.days || {}) };
    if (t.value) days[t.dataset.day] = t.value; else delete days[t.dataset.day];
    return saveDraft({ days });
  }
  if (t.dataset.chk !== undefined) {
    const p = Object.values(D.L).find(x => x.id === t.dataset.pid);
    const checks = CHECKS.map((_, i) => p.checks?.[i] === true);
    checks[+t.dataset.chk] = t.checked;
    try { await rpc('set_checks', { p_permit: p.id, p_checks: checks }); } catch (err) { toast(errText(err)); }
    return route();
  }
  if (t.dataset.par !== undefined) {
    const box = t.closest('.pars'), all = box.querySelectorAll('input[data-par]'), n = box.querySelectorAll('input[data-par]:checked').length;
    const btn = box.querySelector('[data-act=waMsg]'); btn.textContent = parSendLabel(n, all.length); btn.disabled = !n;
    return;
  }
  if (t.id === 'logS') { ui.logSid = t.value; return route(); }
  if (t.id === 'impFile' && t.files[0]) { const text = await t.files[0].text(); imp = { text, ...parseImport(text, SCHOOL_DOMAIN) }; return route(); }
});
$('testbar').addEventListener('change', async e => {
  if (e.target.id !== 'actAs') return;
  try { await rpc('set_acting_as', { p_person: e.target.value || null }); } catch (err) { toast(errText(err)); }
  ui.tab = 'pending'; boot();
});
$('msgCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('msgText').textContent); toast('ההודעה הועתקה'); }
  catch (e) { toast('לא הצלחנו להעתיק. אפשר לסמן את הטקסט ולהעתיק ידנית'); }
});
$('msgClose').addEventListener('click', () => { msgQueue = []; $('msgDlg').close(); });
const msgAdvance = async () => { try { if (!(await nextMessage())) $('msgDlg').close(); } catch (e) { toast(errText(e)); $('msgDlg').close(); } };
$('msgWa').addEventListener('click', () => setTimeout(() => { if (msgQueue.length) msgAdvance(); else $('msgDlg').close(); }, 400));
$('msgNext').addEventListener('click', msgAdvance);

// person dialog
$('pBody').addEventListener('click', async e => {
  const b = e.target.closest('[data-pact]'); if (!b) return;
  const sid = $('pDlg').dataset.id;
  try {
    if (b.dataset.pact === 'unlink') await q(sb.from('guardians').delete().eq('student_id', sid).eq('parent_id', b.dataset.parent));
    if (b.dataset.pact === 'link') { const pid = $('pAddPar').value; if (!pid) return; await q(sb.from('guardians').insert({ student_id: sid, parent_id: pid })); }
    D.guard = await q(sb.from('guardians').select('*'));
    $('pBody').innerHTML = personForm(D.people.find(x => x.id === sid));
  } catch (err) { $('pErr').textContent = errText(err); }
});
$('pForm').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('pDlg').dataset.id;
  const row = {
    full_name: $('pName').value.trim(), role: $('pRole').value, email: $('pEmail').value.trim().toLowerCase() || null,
    grade: $('pGrade').value || null, mentor_id: $('pMentor').value || null, phone: $('pPhone').value.trim() || null, active: $('pActive').checked
  };
  if (!row.full_name) { $('pErr').textContent = 'צריך שם'; return; }
  if (row.role === 'parent' && row.phone && !waPhone(row.phone)) { $('pErr').textContent = 'מספר הטלפון לא נראה תקין'; return; }
  if (row.role !== 'student') { row.grade = null; row.mentor_id = null; }
  try {
    if (id) await q(sb.from('people').update(row).eq('id', id).select()); else await q(sb.from('people').insert(row).select());
    $('pDlg').close(); toast('נשמר'); route();
  } catch (err) { $('pErr').textContent = /duplicate|unique/i.test(errText(err)) ? 'המייל הזה כבר רשום למשתמש.ת אחר.ת' : errText(err); }
});
$('pCancel').addEventListener('click', () => $('pDlg').close());

boot();
