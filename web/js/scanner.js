// סריקת ברקוד במצלמה. משתמש בסורק המובנה של הדפדפן אם יש (כרום באנדרואיד),
// ואחרת בספרייה חיצונית (barcode-detector, מבוססת zxing) שנטענת רק כשצריך.
let det = null;
async function detector() {
  if (det) return det;
  if ('BarcodeDetector' in window) {
    try { if ((await window.BarcodeDetector.getSupportedFormats()).includes('code_128')) return det = new window.BarcodeDetector({ formats: ['code_128'] }); } catch (e) { }
  }
  const m = await import('https://cdn.jsdelivr.net/npm/barcode-detector@3.2.6/ponyfill/+esm');
  return det = new m.BarcodeDetector({ formats: ['code_128'] });
}

// פותח מצלמה בתוך אלמנט video, ומחזיר את הקוד הראשון שנקרא (10 ספרות), או null אם בוטל
export function scanCode(video, { facing = 'environment', signal } = {}) {
  return new Promise(async (resolve, reject) => {
    let stream, timer, done = false;
    const stop = v => { if (done) return; done = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); video.srcObject = null; resolve(v); };
    signal?.addEventListener('abort', () => stop(null));
    try {
      const d = await detector();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      if (done) { stream.getTracks().forEach(t => t.stop()); return; }
      video.srcObject = stream; video.setAttribute('playsinline', ''); video.muted = true; await video.play();
      const tick = async () => {
        if (done) return;
        try {
          const r = await d.detect(video);
          const hit = r.map(x => String(x.rawValue || '').replace(/\D/g, '')).find(x => /^\d{10}$/.test(x));
          if (hit) return stop(hit);
        } catch (e) { }
        timer = setTimeout(tick, 120);
      };
      tick();
    } catch (e) { done = true; stream?.getTracks().forEach(t => t.stop()); reject(e); }
  });
}

// צפצוף ורטט קצרים: גבוה = מותר, נמוך = לא מותר
export function signal(ok) {
  try { navigator.vibrate?.(ok ? 80 : [200, 80, 200]); } catch (e) { }
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain();
    o.frequency.value = ok ? 1046 : 220; o.type = ok ? 'sine' : 'square'; g.gain.value = .08;
    o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + (ok ? .15 : .45)); o.onended = () => a.close();
  } catch (e) { }
}
