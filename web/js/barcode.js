// ברקוד קווי Code 128 (סט C: ספרות בזוגות), כ-SVG. בלי ספריות חיצוניות.
const P = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112').split(' ');

// קוד היתר: 10 ספרות שנגזרות ממזהה ההיתר (אותה נוסחה אפשר לחשב גם במסד:
// ('x' || substr(replace(id::text,'-',''),1,12))::bit(48)::bigint % 10000000000)
export function permitNumber(id) {
  const n = parseInt(String(id).replace(/-/g, '').slice(0, 12), 16) % 1e10;
  return String(n).padStart(10, '0');
}

export function code128c(digits) {
  if (!/^(\d\d)+$/.test(digits)) throw new Error('Code 128C needs an even number of digits');
  const vals = [105];
  for (let i = 0; i < digits.length; i += 2) vals.push(+digits.slice(i, i + 2));
  vals.push(vals.reduce((s, v, i) => s + v * (i || 1), 0) % 103);
  vals.push(106);
  return vals.map(v => P[v]).join('');   // רוחבי פס/רווח לסירוגין, מתחיל בפס
}

// SVG ברוחב מלא, עם שוליים שקטים של 10 מודולים מכל צד
export function barcodeSvg(digits, { height = 90, label = '' } = {}) {
  const w = code128c(digits);
  const quiet = 10;
  const total = [...w].reduce((s, c) => s + +c, 0) + quiet * 2;
  let x = quiet, rects = '';
  [...w].forEach((c, i) => { const n = +c; if (i % 2 === 0) rects += `<rect x="${x}" y="0" width="${n}" height="${height}"/>`; x += n; });
  return `<svg class="bc" viewBox="0 0 ${total} ${height}" preserveAspectRatio="none" role="img" aria-label="${label || 'ברקוד ' + digits}" shape-rendering="crispEdges"><rect width="${total}" height="${height}" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
}
