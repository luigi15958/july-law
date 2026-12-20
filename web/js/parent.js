// חוק יולי · עמוד האישור להורים (קישור אישי, בלי התחברות)
import { sb, configured, esc, fmt, dOnly, daysView, toast, ask, errText } from './lib.js';

const app = document.getElementById('app');
const token = location.hash.slice(1);
const card = h => `<section class="card">${h}</section>`;

async function load() {
  if (!configured) { app.innerHTML = card('<p>המערכת עוד לא מחוברת.</p>'); return; }
  if (!/^[0-9a-f]{40,}$/.test(token)) { app.innerHTML = card('<h2>הקישור לא תקין</h2><p>בקשו מהחונך.ת לשלוח קישור חדש.</p>'); return; }
  const { data: v, error } = await sb.rpc('parent_view', { p_token: token });
  if (error) { app.innerHTML = card(`<p class="err">${esc(errText(error))}</p>`); return; }
  const st = { exit_days: v.exit_days || [0, 1, 3, 4], exit_times: v.times, exit_labels: v.labels };
  const head = `<p class="lbl" style="margin-top:0">שלום ${esc(v.parent || '')}</p>`;
  if (!v.ok) { app.innerHTML = card(`${head}<h2>אי אפשר לאשר בקישור הזה</h2><p>${esc(v.why)}</p>`); return; }
  app.innerHTML = card(`${head}<h2>${esc(v.student)} מבקש.ת להצטרף לחוק יולי</h2>
<p>חוק יולי מאפשר ללומדות וללומדים לצאת מבית הספר לפני סוף היום, בשעות שאין בהן שיעורים. זו זכות שמותנית בחובות, ואפשר להשהות או לשלול אותה.</p>
<p class="lbl">כיתה</p><p>${esc(v.grade)}</p>
<p class="lbl">מה יעשה.תעשה בזמן היציאה</p><p>${esc(v.plan)}</p>
<p class="lbl">ימי היציאה</p>${daysView(v.days, st)}
<div class="note green"><p><b>החונך.ת ${esc(v.mentor)} כבר אישר.ה</b>${v.mentor_at ? ` (${fmt(v.mentor_at)})` : ''}.</p></div>
<label class="tick" style="margin-top:10px"><input type="checkbox" id="ok"> <span>אני מאשר.ת ש${esc(v.student)} י.תצא מבית הספר בימים ובשעות שלמעלה, עד סוף שנת הלימודים (${dOnly(v.expires)}). אני יודע.ת שבזמן היציאה האחריות עלינו, ההורים.</span></label>
<div class="row"><button class="btn go" id="yes">אישור</button><button class="btn" id="no">לא מאשר.ת כרגע</button></div>
<p class="empty" style="font-size:14px">אחרי האישור הבקשה עוברת להנהלה לאישור סופי. הקישור תקף עד ${fmt(v.link_expires)}.</p>`);
  document.getElementById('yes').onclick = () => decide(true);
  document.getElementById('no').onclick = () => decide(false);
}

async function decide(approve) {
  let reason = '';
  if (approve && !document.getElementById('ok').checked) return toast('צריך לסמן את ההצהרה');
  if (!approve) {
    reason = await ask({ title: 'לא מאשר.ת כרגע', text: 'הבקשה תחזור ללומד.ת ולחונך.ת עם ההסבר שלך.', label: 'מה הסיבה? (חובה)', ok: 'שליחה', need: true });
    if (reason === null) return;
  }
  const { error } = await sb.rpc('parent_decide', { p_token: token, p_approve: approve, p_reason: reason });
  if (error) return toast(errText(error));
  app.innerHTML = card(approve
    ? '<h2>תודה, האישור התקבל</h2><p>הבקשה עברה להנהלה לאישור סופי. אפשר לסגור את העמוד.</p>'
    : '<h2>תודה, התשובה התקבלה</h2><p>הבקשה חזרה ללומד.ת ולחונך.ת עם ההסבר שלך. אם תרצו לדבר על זה, אפשר לפנות לחונך.ת.</p>');
}

load();
