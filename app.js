(function () {
'use strict';
const A = window.ARCO;
const $ = (id) => document.getElementById(id);
const PH = { IDLE: ['EN ESPERA', '#8193A5'], DRAW: ['TENSADO', '#4DA3FF'], AIM: ['APUNTADO', '#35D07F'], RELEASE: ['SUELTA', '#FF5C5C'], FOLLOW: ['SEGUIMIENTO', '#FF9F1C'] };
const TH = [['draw_w', 'Umbral de tensado (rad/s)', 0.05], ['aim_w', 'Umbral de mira quieta (rad/s)', 0.01], ['aim_hold', 'Tiempo quieto para apuntar (s)', 0.05],
            ['rel_w', 'Suelta: velocidad angular (rad/s)', 0.1], ['rel_acc', 'Suelta: aceleración (m/s²)', 0.5], ['follow_s', 'Ventana de seguimiento (s)', 0.1]];
const sc = (s) => s >= 75 ? '#35D07F' : s >= 50 ? '#FF9F1C' : '#FF5C5C';

// ---------- estado y ajustes guardados ----------
const store = JSON.parse(localStorage.getItem('arco_x8') || '{}');
const S = {
  mode: store.mode || 'compuesto',
  axes: Object.assign({ axisH: 0, axisV: 1, invH: false, invV: false }, store.axes),
  over: store.over || { compuesto: {}, olimpico: {} },
  det: null, tb: new A.TimeBase(), calibrated: false, cal: [], calT0: null, gyroOff: [0, 0, 0],
  shots: [], raw: [], rawT0: null, t0wall: null, trail: [], ang: [0, 0], prev: 'IDLE', sel: null,
  dev: null, demo: null
};
const save = () => localStorage.setItem('arco_x8', JSON.stringify({ mode: S.mode, axes: S.axes, over: S.over }));
function cfg() { return Object.assign({}, A.MODES[S.mode], S.over[S.mode] || {}, S.axes); }
function newDet(g) { S.det = new A.Detector(cfg(), g || 9.81); }
newDet();
const setStatus = (t, c) => { $('status').textContent = t; $('status').style.color = c || '#8193A5'; };

// ---------- canvas ----------
function fit(c) {
  const r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  const x = c.getContext('2d'); x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, w, h); return [x, w, h];
}
function drawTarget(trails) {
  const [x, w, h] = fit($('target'));
  let ext = 3;
  trails.forEach(t => t.pts.forEach(p => { ext = Math.max(ext, Math.abs(p[0]) * 1.15, Math.abs(p[1]) * 1.15); }));
  const R = Math.min(10, Math.ceil(ext)), k = (Math.min(w, h) / 2 - 6) / R, cx = w / 2, cy = h / 2;
  x.strokeStyle = '#2A3441'; x.lineWidth = 1;
  for (let r = 1; r <= R; r++) { x.beginPath(); x.arc(cx, cy, r * k, 0, 7); x.stroke(); }
  x.setLineDash([4, 4]); x.beginPath(); x.moveTo(cx, 0); x.lineTo(cx, h); x.moveTo(0, cy); x.lineTo(w, cy); x.stroke(); x.setLineDash([]);
  trails.forEach(t => {
    if (!t.pts.length) return;
    x.strokeStyle = t.color; x.lineWidth = t.width || 2.5; x.setLineDash(t.dash || []); x.beginPath();
    t.pts.forEach((p, i) => { const X = cx + p[0] * k, Y = cy - p[1] * k; i ? x.lineTo(X, Y) : x.moveTo(X, Y); }); x.stroke(); x.setLineDash([]);
    if (t.dot) { const p = t.pts[t.pts.length - 1]; x.fillStyle = '#FF5A1F'; x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.arc(cx + p[0] * k, cy - p[1] * k, 7, 0, 7); x.fill(); x.stroke(); }
  });
}
function drawTimeline(s) {
  const [x, w, h] = fit($('timeline')); if (!s) return;
  const L = 38, B = 20, T = 6, tt = s.tt, t0 = tt[0], t1 = tt[tt.length - 1], mx = Math.max(60, ...s.w);
  const X = (t) => L + (t - t0) / (t1 - t0) * (w - L - 6), Y = (v) => h - B - v / mx * (h - B - T);
  const reg = (a, b, c) => { x.fillStyle = c + '33'; x.fillRect(X(a), T, X(b) - X(a), h - B - T); };
  const [d0, a0, fe] = s.bounds;
  reg(d0, a0 !== null ? a0 : 0, '#4DA3FF'); if (a0 !== null) reg(a0, 0, '#35D07F'); reg(0, fe, '#FF9F1C');
  x.strokeStyle = '#FF5C5C'; x.lineWidth = 2; x.beginPath(); x.moveTo(X(0), T); x.lineTo(X(0), h - B); x.stroke();
  x.strokeStyle = '#FF5A1F'; x.lineWidth = 1.5; x.beginPath(); tt.forEach((t, i) => i ? x.lineTo(X(t), Y(s.w[i])) : x.moveTo(X(t), Y(s.w[i]))); x.stroke();
  x.fillStyle = '#8193A5'; x.font = '10px sans-serif'; x.fillText('°/s', 4, 12); x.fillText('t respecto a la suelta (s)', w / 2 - 50, h - 4);
  for (let t = Math.ceil(t0); t <= t1; t++) x.fillText(t, X(t) - 3, h - 10 - 4 + 4);
}
function drawBars() {
  const [x, w, h] = fit($('bars')); const n = S.shots.length; if (!n) return;
  const bw = Math.min(30, (w - 20) / n); x.font = '10px sans-serif';
  S.shots.forEach((s, i) => { const bh = s.score / 100 * (h - 20), X = 10 + i * (w - 20) / n; x.fillStyle = sc(s.score); x.fillRect(X, h - 16 - bh, bw * 0.8, bh); x.fillStyle = '#8193A5'; x.fillText(s.n, X, h - 4); });
}

// ---------- UI ----------
const card = (t, id) => `<div class="card"><div class="t">${t}</div><div class="v" id="${id}">--</div></div>`;
$('cards').innerHTML = card('ESTABILIDAD', 'c_stab') + card('TIEMPO DE APUNTADO', 'c_aim') + card('CONTROL DE SUELTA', 'c_rel') + card('SEGUIMIENTO', 'c_fol') + card('TIEMPO DE TENSADO', 'c_draw') + card('VELOCIDAD EN MIRA', 'c_spd');
$('sess').innerHTML = card('DISPAROS', 's_n') + card('PUNTUACIÓN MEDIA', 's_avg') + card('MEJOR', 's_best') + card('CONSISTENCIA (σ)', 's_sd');
const setC = (id, txt, col) => { const e = $(id); e.textContent = txt; e.style.color = col || '#fff'; };

function showShot(s) {
  S.sel = s;
  const c = sc(s.score); $('score').textContent = s.score; $('score').style.borderColor = c; $('score').style.color = c;
  setC('c_stab', s.stability.toFixed(0) + '%', sc(s.stability)); setC('c_aim', s.aimTime.toFixed(1) + ' s');
  setC('c_rel', s.release.toFixed(0) + '%', sc(s.release)); setC('c_fol', s.follow.toFixed(0) + '%', sc(s.follow));
  setC('c_draw', s.drawTime.toFixed(1) + ' s'); setC('c_spd', s.speed.toFixed(1) + ' °/s');
  drawTarget([{ pts: s.pre, color: '#35D07F', width: 3, dot: true }, { pts: s.post, color: '#FF9F1C', dash: [5, 4] }]);
  drawTimeline(s);
}
function addShot(s) {
  S.shots.push(s); showShot(s);
  const sco = S.shots.map(x => x.score), m = sco.reduce((a, b) => a + b, 0) / sco.length;
  const sd = Math.sqrt(sco.reduce((a, b) => a + (b - m) ** 2, 0) / sco.length);
  setC('s_n', sco.length); setC('s_avg', m.toFixed(0), sc(m)); setC('s_best', Math.max(...sco), sc(Math.max(...sco))); setC('s_sd', sco.length > 1 ? sd.toFixed(1) : '--');
  const b = document.createElement('button');
  b.innerHTML = `<span>#${s.n} · ${s.mode} · ${s.when}</span><b style="color:${sc(s.score)}">${s.score}</b>`;
  b.onclick = () => { showShot(s); tab('shot'); };
  $('list').appendChild(b); drawBars();
}
function newSession() {
  S.shots = []; S.raw = []; S.rawT0 = null; $('list').innerHTML = ''; newDet(S.det.gRef); S.trail = [];
  ['s_n', 's_avg', 's_best', 's_sd'].forEach(i => setC(i, '--')); $('score').textContent = '--'; $('score').style.borderColor = '#2A3441';
  drawTarget([]); drawTimeline(null); drawBars();
}
function tab(n) {
  ['shot', 'session', 'settings'].forEach(t => { $('tab-' + t).hidden = t !== n; });
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === n));
  requestAnimationFrame(() => { if (n === 'shot') { S.sel ? showShot(S.sel) : drawTarget([]); } if (n === 'session') drawBars(); });
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => tab(b.dataset.tab));

// ---------- modo / ajustes ----------
function renderSettings() {
  document.querySelectorAll('#modes button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.mode));
  $('thTitle').textContent = 'UMBRALES · ' + A.MODES[S.mode].name.toUpperCase();
  const c = cfg();
  $('th').innerHTML = TH.map(([k, l, st]) => `<div class="row"><span>${l}</span><input type="number" step="${st}" data-k="${k}" value="${c[k]}"></div>`).join('');
  $('th').querySelectorAll('input').forEach(i => i.onchange = () => {
    S.over[S.mode] = S.over[S.mode] || {}; S.over[S.mode][i.dataset.k] = parseFloat(i.value); save(); Object.assign(S.det.cfg, cfg());
  });
  $('axisH').value = S.axes.axisH; $('axisV').value = S.axes.axisV; $('invH').checked = S.axes.invH; $('invV').checked = S.axes.invV;
}
document.querySelectorAll('#modes button').forEach(b => b.onclick = () => {
  S.mode = b.dataset.mode; save(); renderSettings();
  const g = S.det.gRef; newDet(g); setStatus('● Modo ' + A.MODES[S.mode].name, '#4DA3FF');
});
['axisH', 'axisV'].forEach(i => $(i).onchange = () => { S.axes[i] = parseInt($(i).value); save(); Object.assign(S.det.cfg, cfg()); });
['invH', 'invV'].forEach(i => $(i).onchange = () => { S.axes[i] = $(i).checked; save(); Object.assign(S.det.cfg, cfg()); });
$('bReset').onclick = () => { S.over[S.mode] = {}; save(); renderSettings(); Object.assign(S.det.cfg, cfg()); };
$('bNew').onclick = newSession;

// ---------- procesamiento ----------
function onPacket(real, v) {
  const t = S.tb.stamp(real);
  if (!S.calibrated) {
    if (S.calT0 === null) S.calT0 = t;
    S.cal.push(v); const el = t - S.calT0;
    setStatus(`● CALIBRANDO ${el.toFixed(1)}/5.0 s · deja el arco quieto`, '#FF9F1C');
    if (el >= 5) {
      const sd = (k) => { const m = S.cal.reduce((a, r) => a + r[k], 0) / S.cal.length; return Math.sqrt(S.cal.reduce((a, r) => a + (r[k] - m) ** 2, 0) / S.cal.length); };
      if (S.cal.length < 10 || Math.max(sd(0), sd(1), sd(2)) > 0.35 || Math.max(sd(3), sd(4), sd(5)) > 0.10) { S.cal = []; S.calT0 = t; return; }
      S.gyroOff = [3, 4, 5].map(k => S.cal.reduce((a, r) => a + r[k], 0) / S.cal.length);
      newDet(S.cal.reduce((a, r) => a + Math.hypot(r[0], r[1], r[2]), 0) / S.cal.length);
      S.calibrated = true; setStatus('● LISTO · puedes disparar', '#35D07F');
    }
    return;
  }
  const acc = v.slice(0, 3), gyr = [v[3] - S.gyroOff[0], v[4] - S.gyroOff[1], v[5] - S.gyroOff[2]];
  if (S.rawT0 === null) { S.rawT0 = t; S.t0wall = Date.now(); }
  S.raw.push([t - S.rawT0, ...acc, ...gyr]);
  const shot = S.det.push(t, acc, gyr), st = S.det.state;
  if (st !== S.prev) {
    if (st === 'DRAW' || st === 'AIM') { S.ang = [0, 0]; S.trail = []; }
    S.prev = st;
  }
  if (st === 'DRAW' || st === 'AIM') {
    const h = A.hv(gyr, S.det.cfg); S.ang[0] += h[0] * S.det.dt * 180 / Math.PI; S.ang[1] += h[1] * S.det.dt * 180 / Math.PI;
    S.trail.push([S.ang[0], S.ang[1]]); if (S.trail.length > 200) S.trail.shift();
  }
  if (shot) { S.trail = []; addShot(shot); }
}
setInterval(() => {
  const d = S.det, st = d.state; let key = st;
  if (st === 'RELEASE') key = (d.lastT - d.tRel) < 0.25 ? 'RELEASE' : 'FOLLOW';
  let extra = '';
  if (st === 'AIM' && d.tAim !== null) extra = '  ' + (d.lastT - d.tAim).toFixed(1) + ' s';
  else if (st === 'DRAW' && d.tDraw !== null) extra = '  ' + (d.lastT - d.tDraw).toFixed(1) + ' s';
  const [name, col] = PH[key]; $('phase').textContent = name + extra; $('phase').style.color = col; $('phase').style.borderColor = col;
  if ((st === 'DRAW' || st === 'AIM') && S.trail.length && !$('tab-shot').hidden) drawTarget([{ pts: S.trail, color: '#4DA3FF', dot: true }]);
}, 60);

// ---------- Bluetooth ----------
async function connect() {
  if (!navigator.bluetooth) {
    setStatus('● Este navegador no soporta Bluetooth web (iPhone: usa Bluefy)', '#FF5C5C'); return;
  }
  try {
    stopDemo();
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'ARCO_IMU' }], optionalServices: [A.SERVICE_UUID] });
    S.dev = dev; dev.addEventListener('gattserverdisconnected', onDisc);
    await attach();
  } catch (e) { setStatus('● ' + (e.message || e), '#FF5C5C'); }
}
async function attach() {
  setStatus('● Conectando...', '#FF9F1C');
  const srv = await S.dev.gatt.connect();
  const ch = await (await srv.getPrimaryService(A.SERVICE_UUID)).getCharacteristic(A.CHAR_UUID);
  const dec = new TextDecoder();
  ch.addEventListener('characteristicvaluechanged', (ev) => {
    const p = dec.decode(ev.target.value).trim().split(',').map(Number);
    if (p.length === 6 && p.every(Number.isFinite)) onPacket(performance.now() / 1000, p);
  });
  await ch.startNotifications();
  S.tb = new A.TimeBase(); S.calibrated = false; S.cal = []; S.calT0 = null;
  $('bConn').textContent = 'Desconectar'; $('bCal').disabled = false;
}
function onDisc() {
  $('bConn').textContent = 'Conectar'; $('bCal').disabled = true; setStatus('● Desconectado · reintentando...', '#FF9F1C');
  let n = 0; const retry = async () => { if (S.dev && !S.dev.gatt.connected && n++ < 5) { try { await attach(); } catch (e) { setTimeout(retry, 2000); } } };
  setTimeout(retry, 1500);
}
$('bConn').onclick = () => { if (S.dev && S.dev.gatt.connected) { S.dev.removeEventListener('gattserverdisconnected', onDisc); S.dev.gatt.disconnect(); S.dev = null; $('bConn').textContent = 'Conectar'; $('bCal').disabled = true; setStatus('● Desconectado'); } else connect(); };
$('bCal').onclick = () => { S.calibrated = false; S.cal = []; S.calT0 = null; };

// ---------- demo (sin sensor) ----------
function stopDemo() { if (S.demo) { clearInterval(S.demo); S.demo = null; $('bDemo').textContent = 'Demo'; } }
$('bDemo').onclick = () => {
  if (S.demo) { stopDemo(); setStatus('● Demo detenida'); return; }
  const g = () => { let u = 0; for (let i = 0; i < 6; i++) u += Math.random(); return (u - 3) * 1.4; };
  let i = 0, noise = 0.1, tb = performance.now() / 1000; S.calibrated = true; newDet(9.81); S.gyroOff = [0, 0, 0];
  $('bDemo').textContent = 'Parar demo'; setStatus('● DEMO · datos simulados', '#4DA3FF');
  S.demo = setInterval(() => {
    for (let k = 0; k < 1; k++) {
      const tc = (i++ % 800) / 50; if (tc === 0) noise = 0.03 + Math.random() * 0.2;
      const gy = [g() * 0.02, g() * 0.02, g() * 0.02], a = [g() * 0.03, g() * 0.03, 9.81 + g() * 0.03];
      if (tc >= 2 && tc < 5) { gy[0] += 0.9 * Math.sin((tc - 2) * 2); gy[1] += 0.7; }
      else if (tc >= 5 && tc < 9) { gy[0] += g() * noise; gy[1] += g() * noise; gy[2] += g() * noise; }
      else if (tc >= 9 && tc < 9.06) { gy[0] += 3.5; a[0] += 15; }
      else if (tc >= 9.1 && tc < 10.4) { gy[1] -= 1.2 * Math.exp(-(tc - 9.1) * 3); }
      tb += 0.02; onPacket(tb, [...a, ...gy]);
    }
  }, 20);
};

// ---------- CSV ----------
$('file').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const r = A.analyseCSV(await f.text(), cfg());
  if (r.error) { setStatus('● ' + r.error, '#FF5C5C'); return; }
  newSession(); r.shots.forEach(addShot);
  setStatus(`● ${f.name}: ${r.shots.length} disparos detectados`, r.shots.length ? '#35D07F' : '#FF9F1C'); tab('shot');
};
function download(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
$('bExpSum').onclick = () => download(`arco_resumen_${stamp()}.csv`, 'n,modo,hora,puntuacion,estabilidad,apuntado_s,tensado_s,suelta,seguimiento,velocidad_deg_s,dispersion_deg\n' +
  S.shots.map(s => [s.n, s.mode, s.when, s.score, s.stability.toFixed(1), s.aimTime.toFixed(2), s.drawTime.toFixed(2), s.release.toFixed(1), s.follow.toFixed(1), s.speed.toFixed(2), s.spread.toFixed(2)].join(',')).join('\n'));
$('bExpRaw').onclick = () => download(`sesion_${stamp()}.csv`, 'tiempo_s,fecha_hora,ax_m_s2,ay_m_s2,az_m_s2,gx_rad_s,gy_rad_s,gz_rad_s\n' +
  S.raw.map(r => [r[0].toFixed(6), new Date((S.t0wall || Date.now()) + r[0] * 1000).toISOString(), ...r.slice(1)].join(',')).join('\n'));

// ---------- inicio ----------
renderSettings(); tab('shot'); addEventListener('resize', () => { S.sel ? showShot(S.sel) : drawTarget([]); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
