// כלים משותפים לאפליקציה ולעמוד ההורים
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

export const ST = { none: 'אין בקשה', draft: 'טיוטה', pending_mentor: 'ממתין.ה לחונך.ת', pending_parent: 'ממתין.ה להורה', pending_admin: 'ממתין.ה להנהלה', active: 'פעיל', suspended: 'מושהה', revoked: 'נשלל', expired: 'פג תוקף' };
export const ROLE = { student: 'לומד.ת', parent: 'הורה', mentor: 'חונך.ת', admin: 'הנהלה', gate: 'שער', sysadmin: 'מנהל.ת מערכת', system: 'אוטומטי' };
export const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export const SPEC = ['#3B803D', '#ECB743', '#81B7E5', '#E15E88', '#7B5B4C', '#C82F29', '#2E7DB5', '#695F93', '#DF5D29'];
export const CHECKS = ['שוחחנו על הבקשה ועל מה שהלומד.ת יעשה.תעשה בזמן היציאה', 'ימי ושעות היציאה שנבחרו מתאימים למערכת של הלומד.ת', 'הלומד.ת עומד.ת בחובות: נוכחות, מפגשי חונכות ושיעורים שבחר.ה', 'הלומד.ת מכיר.ה את הכללים: יוצאים רק דרך השער ורק בשעות המאושרות', 'אין לי התנגדות חינוכית ליציאה'];

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
export const fmt = iso => { if (!iso) return ''; const d = new Date(iso); return `<bdi dir="ltr">${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}</bdi>`; };
export const dOnly = s => { if (!s) return ''; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return `${d}.${m}.${y}`; };
export const dShort = iso => { const d = new Date(iso); return `${d.getDate()}.${d.getMonth() + 1}`; };

export function chip(st) { return `<span class="chip s-${esc(st)}">${esc(ST[st] || st)}</span>`; }

export function avatar(p) {
  const h = [...String(p.id || p.full_name || 'x')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const bg = SPEC[h % 9], shirt = SPEC[(h % 9 + 4) % 9], skin = ['#F1C9A5', '#E0AC84', '#C68B62', '#8D5A3B'][(h >> 2) % 4], hair = ['#2E2823', '#6B4226', '#9a6a1c', '#3a2a20'][(h >> 4) % 4];
  const long = (h >> 6) % 2;
  return `<svg viewBox="0 0 64 64" role="img" aria-label="אווטאר של ${esc(p.full_name)}"><rect width="64" height="64" fill="${bg}"/>${long ? `<rect x="16" y="22" width="32" height="27" rx="10" fill="${hair}"/>` : ''}<circle cx="32" cy="67" r="24" fill="${shirt}"/><circle cx="32" cy="31" r="13" fill="${skin}"/><path d="M19 31c0-9 6-15 13-15s13 6 13 15c-4-5-9-7-13-7s-9 2-13 7z" fill="${hair}"/><circle cx="27" cy="32" r="1.7" fill="#2E2823"/><circle cx="37" cy="32" r="1.7" fill="#2E2823"/><path d="M27.5 37q4.5 3.5 9 0" stroke="#2E2823" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>`;
}
export function face(p, url, cls = '') {
  const img = url && /^https:\/\//.test(url) ? `<img src="${esc(url)}" alt="תמונה של ${esc(p.full_name)}">` : avatar(p);
  return `<span class="face ${cls}">${img}</span>`;
}

// ימי היציאה של בקשה, לתצוגה
export function daysView(days, st) {
  const lbl = Object.fromEntries((st.exit_times || []).map((t, i) => [t, (st.exit_labels || [])[i] || '']));
  return `<ul class="appr days">${[0, 1, 2, 3, 4].map(d => {
    const t = days?.[d];
    const allowed = (st.exit_days || []).includes(d);
    const txt = !allowed ? 'אין חוק יולי ביום הזה' : t ? `יציאה ב-<bdi dir="ltr">${esc(t)}</bdi> (${esc(lbl[t] || '')})` : 'בלי יציאה';
    return `<li class="${t ? 'yes' : ''}"><b>${DAYS[d]}:</b> ${txt}</li>`;
  }).join('')}</ul>`;
}

// ---------- וואטסאפ ----------
export function waPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = '972' + d.slice(1);
  return d.length >= 11 ? d : '';
}
// פורמט ההודעה להורה. משתמשים ב-*כוכביות* להדגשה בוואטסאפ.
export function parentMessage({ parent, student, grade, days, mentor, link, until, st }) {
  const lbl = Object.fromEntries((st.exit_times || []).map((t, i) => [t, (st.exit_labels || [])[i] || '']));
  const lines = Object.keys(days || {}).map(Number).sort().map(d => `• ${DAYS[d]}: ${days[d]} (${lbl[days[d]] || ''})`);
  return [
    `שלום ${parent},`,
    ``,
    `${student} (${grade}) ביקש.ה להצטרף *לחוק יולי*, כלומר יציאה מבית הספר לפני סוף היום, בשעות שאין בהן שיעורים.`,
    ``,
    `*הימים שנבחרו:*`,
    ...lines,
    ``,
    `${mentor}, החונך.ת, כבר אישר.ה. עכשיו מחכים לאישור שלך:`,
    link,
    ``,
    `הקישור אישי לך ותקף עד ${until}. בבקשה לא להעביר אותו הלאה.`,
    `לשאלות אפשר לפנות ל${mentor}.`,
    ``,
    st.school_name || 'בית הספר הדמוקרטי הוד השרון'
  ].join('\n');
}
export const waUrl = (phone, text) => `https://wa.me/${waPhone(phone)}?text=${encodeURIComponent(text)}`;

// ---------- תמונה: הקטנה לפני העלאה ----------
export async function shrink(file, max = 640) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, bad) => c.toBlob(b => b ? ok(b) : bad(new Error('blob')), 'image/jpeg', 0.82));
  } finally { URL.revokeObjectURL(url); }
}

// ---------- הודעות ודיאלוג ----------
let tt;
export function toast(msg) { const e = document.getElementById('toast'); e.textContent = msg; e.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => e.classList.remove('on'), 3600); }
export function ask({ title, text, label, ok, danger, need }) {
  const $ = id => document.getElementById(id);
  return new Promise(res => {
    const dlg = $('dlg');
    $('dlgT').textContent = title; $('dlgX').textContent = text || ''; $('dlgL').textContent = label || ''; $('dlgR').value = ''; $('dlgRW').hidden = !label; $('dlgErr').textContent = '';
    $('dlgOk').textContent = ok; $('dlgOk').className = 'btn ' + (danger ? 'danger' : 'pri');
    const done = v => { dlg.close(); $('dlgForm').onsubmit = null; $('dlgCancel').onclick = null; dlg.oncancel = null; res(v); };
    $('dlgForm').onsubmit = e => { e.preventDefault(); const v = $('dlgR').value.trim(); if (need && !v) { $('dlgErr').textContent = 'צריך לכתוב סיבה'; $('dlgR').focus(); return; } done(v); };
    $('dlgCancel').onclick = () => done(null);
    dlg.oncancel = e => { e.preventDefault(); done(null); };
    dlg.showModal(); if (label) $('dlgR').focus();
  });
}
// הודעות שגיאה טכניות -> עברית ברורה
export function errText(e) {
  const m = String((e && (e.message || e.error_description || e.msg)) || '');
  if (!m) return 'משהו השתבש. נסו שוב.';
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(m)) return 'אין חיבור לאינטרנט, או שהשרת לא זמין. בדקו את החיבור ונסו שוב.';
  if (/jwt expired|invalid jwt|refresh token|not authenticated|401/i.test(m)) return 'פג תוקף הכניסה. צריך לצאת ולהיכנס שוב.';
  if (/permits_one_open|duplicate key/i.test(m)) return 'הפעולה כבר בוצעה. מרעננים את המסך.';
  if (/permits_plan_len|audit_reason_len|too long/i.test(m)) return 'הטקסט ארוך מדי. אפשר עד 1000 תווים.';
  if (/permission denied|row-level security|violates row-level/i.test(m)) return 'אין לך הרשאה לפעולה הזו.';
  if (/rate limit|too many requests|429/i.test(m)) return 'יותר מדי פעולות בבת אחת. מחכים רגע ומנסים שוב.';
  if (/payload too large|exceeded the maximum|413/i.test(m)) return 'הקובץ גדול מדי.';
  if (/^[\x00-\x7F]*$/.test(m)) return 'משהו השתבש. נסו שוב. (' + m.slice(0, 80) + ')';
  return m;
}
