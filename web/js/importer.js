// ייבוא משתמשים: פענוח טבלה שהודבקה מ-Google Sheets (טאבים) או קובץ CSV.
export const TEMPLATE_HEADERS = ['שם מלא', 'מייל', 'תפקיד', 'כיתה', 'מייל חונך.ת', 'הורה 1', 'טלפון הורה 1', 'הורה 2', 'טלפון הורה 2'];
export const TEMPLATE_EXAMPLE = [
  ['רוני לוי (דוגמה, למחוק)', 'roni@hhds.org.il', 'חונך.ת', '', '', '', '', '', ''],
  ['נועה כהן (דוגמה, למחוק)', 'noa@hhds.org.il', 'לומד.ת', 'ח׳', 'roni@hhds.org.il', 'מיכל כהן', '050-1234567', 'דני כהן', '052-7654321']
];

const key = s => String(s || '').toLowerCase().replace(/\[.*?\]/g, '').replace(/[\s.'"׳״`_\-:]/g, '');
const ALIAS = {
  name: ['שםמלא', 'שם', 'fullname', 'name'],
  first: ['שםפרטי', 'firstname'],
  last: ['שםמשפחה', 'lastname'],
  email: ['מייל', 'אימייל', 'דואל', 'דואראלקטרוני', 'email', 'emailaddress', 'מיילגוגל'],
  role: ['תפקיד', 'role', 'סוג'],
  grade: ['כיתה', 'שכבה', 'grade', 'class'],
  mentor: ['מיילחונךת', 'מיילחונך', 'מיילחונכת', 'חונךת', 'חונך', 'חונכת', 'mentor', 'mentoremail'],
  p1: ['הורה1', 'שםהורה1', 'parent1'], t1: ['טלפוןהורה1', 'נייד1', 'phone1', 'parent1phone'],
  p2: ['הורה2', 'שםהורה2', 'parent2'], t2: ['טלפוןהורה2', 'נייד2', 'phone2', 'parent2phone']
};
const ROLES = {
  student: ['לומדת', 'לומד', 'תלמיד', 'תלמידה', 'תלמידת', 'student'],
  mentor: ['חונךת', 'חונך', 'חונכת', 'מורה', 'מורהחונך', 'צוות', 'mentor', 'teacher'],
  admin: ['הנהלה', 'מנהל', 'מנהלת', 'מנהלת', 'admin'],
  gate: ['שער', 'עמדתשער', 'gate']
};
const GRADES = { 'ז': 'ז׳', 'ח': 'ח׳', 'ט': 'ט׳', 'י': 'י׳', 'יא': 'י״א', 'יב': 'י״ב', '7': 'ז׳', '8': 'ח׳', '9': 'ט׳', '10': 'י׳', '11': 'י״א', '12': 'י״ב' };

export function splitTable(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}

export function normGrade(g) {
  g = String(g || '').trim(); if (!g) return '';
  const k = g.replace(/[\s'"׳״`]/g, '').replace(/^(\d+)$/, '$1');
  if (GRADES[k]) return GRADES[k];
  const m = k.match(/^(יב|יא|[א-ט]|י)\d*$/) || k.match(/^(1[0-2]|[7-9])\D/);
  if (m && GRADES[m[1]]) return GRADES[m[1]];
  if (m) return m[1] + '׳';
  return g;
}
export function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return d;
}

// returns { rows: [...] for the server, problems: [{row, msg}], cols: found column names }
export function parseImport(text, domain = '') {
  const t = splitTable(text);
  if (t.length < 2) return { rows: [], problems: [{ row: 0, msg: 'צריך שורת כותרות ולפחות שורה אחת של נתונים' }], cols: [] };
  const head = t[0].map(key);
  const col = {};
  for (const [f, names] of Object.entries(ALIAS)) { const i = head.findIndex(h => names.includes(h)); if (i >= 0) col[f] = i; }
  const problems = [];
  if (col.name === undefined && col.first === undefined) problems.push({ row: 1, msg: 'לא מצאתי עמודת "שם מלא"' });
  if (col.email === undefined) problems.push({ row: 1, msg: 'לא מצאתי עמודת "מייל"' });
  if (problems.length) return { rows: [], problems, cols: Object.keys(col) };
  const get = (r, f) => col[f] === undefined ? '' : String(r[col[f]] ?? '').trim();
  const rows = []; const seen = new Map();
  t.slice(1).forEach((r, i) => {
    const n = i + 2;
    const name = get(r, 'name') || [get(r, 'first'), get(r, 'last')].filter(Boolean).join(' ');
    const email = get(r, 'email').toLowerCase();
    const grade = normGrade(get(r, 'grade'));
    let role = Object.keys(ROLES).find(k => ROLES[k].includes(key(get(r, 'role'))));
    if (!role && !get(r, 'role') && grade) role = 'student';
    if (!name && !email) return;
    if (!name) return problems.push({ row: n, msg: 'חסר שם' });
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return problems.push({ row: n, msg: `${name}: חסר מייל תקין` });
    if (!role) return problems.push({ row: n, msg: `${name}: תפקיד לא מוכר "${get(r, 'role')}" (לומד.ת / חונך.ת / הנהלה / שער)` });
    if (seen.has(email)) return problems.push({ row: n, msg: `${name}: המייל כבר מופיע בשורה ${seen.get(email)}` });
    seen.set(email, n);
    if (domain && !email.endsWith('@' + domain)) problems.push({ row: n, msg: `${name}: המייל לא של ${domain} (אייבא, אבל הכניסה עם Google תעבוד רק לחשבון הזה)`, warn: true });
    const parents = [['p1', 't1'], ['p2', 't2']].map(([a, b]) => ({ name: get(r, a), phone: normPhone(get(r, b)) })).filter(p => p.name || p.phone);
    if (role === 'student') {
      if (!grade) problems.push({ row: n, msg: `${name}: חסרה כיתה`, warn: true });
      parents.forEach(p => { if (p.phone && !/^0\d{8,9}$/.test(p.phone)) problems.push({ row: n, msg: `${name}: טלפון הורה לא נראה תקין (${p.phone})`, warn: true }); });
      if (!parents.length) problems.push({ row: n, msg: `${name}: אין הורים בשורה`, warn: true });
    }
    rows.push({ row: n, name, email, role, grade: role === 'student' ? grade : '', mentor: role === 'student' ? get(r, 'mentor') : '', parents: role === 'student' ? parents : [] });
  });
  return { rows, problems, cols: Object.keys(col) };
}

export function templateCsv() {
  const q = v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  return '\uFEFF' + [TEMPLATE_HEADERS, ...TEMPLATE_EXAMPLE].map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}
