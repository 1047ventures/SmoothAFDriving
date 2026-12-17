// Habit lesson drawings (Rewards → Habits → lesson sheet). Technical, to-scale
// diagrams with live numbers, in the same style as public/pedal-feel.html:
// right next to wrong, cause → effect in sync, Play/Pause, speed and a scrub.
// Each one runs its own animation frame loop and stops once the sheet closes.

const NS = 'http://www.w3.org/2000/svg';
const C = { cream: '#F2F1EE', dim: '#A5A4A0', muted: '#8A8986', tang: '#FF6A3D', gold: '#FFB23D', good: '#3FC46A', danger: '#E5484D', road: '#141416', line: '#3a3a3e' };
const MPH = 2.23694, G = 9.81;
const el = (p, tag, a = {}, txt) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; p.appendChild(e); return e; };
const set = (e, a) => { for (const k in a) e.setAttribute(k, a[k]); };
const f1 = x => x.toFixed(1);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
const seg = (t, k) => { if (t <= k[0][0]) return k[0][1]; for (let i = 1; i < k.length; i++) if (t <= k[i][0]) return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * ease((t - k[i - 1][0]) / (k[i][0] - k[i - 1][0])); return k[k.length - 1][1]; };
const text = (svg, x, y, s, fill, cls = 'la-co', anchor = 'start') => el(svg, 'text', { x, y, class: cls, fill, 'text-anchor': anchor }, s);
function ro(svg, x, y, key, color) { el(svg, 'text', { x, y, class: 'la-k' }, key); const v = el(svg, 'text', { x, y: y + 18, class: 'la-v', fill: color || C.cream }); return s => { v.textContent = s; }; }
function series(D, dt, step, init) { const out = []; let s = init; for (let i = 0; i * dt <= D + 1e-9; i++) { out.push(s); s = step(s, i * dt, dt); } return t => out[clamp(Math.round(t / dt), 0, out.length - 1)]; }

function topCar(svg, color, o = {}) {
  const L = o.L || 20, W = o.W || 10, g = el(svg, 'g');
  const glow = el(g, 'rect', { x: -L / 2 - 7, y: -W / 2 - 1, width: 8, height: W + 2, rx: 3, fill: '#ff3b30', opacity: 0 });
  if (o.ghost) el(g, 'rect', { x: -L / 2, y: -W / 2, width: L, height: W, rx: 2.5, fill: 'none', stroke: color, 'stroke-width': 1.3, 'stroke-dasharray': '3 2' });
  else { el(g, 'rect', { x: -L / 2, y: -W / 2, width: L, height: W, rx: 2.5, fill: color }); el(g, 'rect', { x: L / 2 - 8, y: -W / 2 + 1.5, width: 3, height: W - 3, rx: 1, fill: '#0B0B0C', opacity: .55 }); }
  return {
    g,
    at(x, y, rot = 0) { set(g, { transform: `translate(${f1(x)} ${f1(y)}) rotate(${f1(rot)})` }); },
    brake(b) { set(glow, { opacity: f1(clamp(b, 0, 1) * .75) }); },
  };
}
function chart(svg, x, y, w, h, o) {
  el(svg, 'rect', { x, y, width: w, height: h, rx: 4, fill: '#111113', stroke: '#2a2a2d' });
  if (o.label) el(svg, 'text', { x, y: y - 6, class: 'la-k' }, o.label);
  const X = v => x + (v - o.x0) / (o.x1 - o.x0) * w, Y = v => y + h - 4 - (v - o.y0) / (o.y1 - o.y0) * (h - 8);
  for (const gv of o.grid || []) { el(svg, 'line', { x1: x, x2: x + w, y1: f1(Y(gv)), y2: f1(Y(gv)), stroke: '#232326' }); el(svg, 'text', { x: x + 3, y: f1(Y(gv) - 2), class: 'la-k', 'font-size': 8 }, gv + (o.yUnit || '')); }
  const line = (f, color, wdt = 2, dash) => { let d = ''; for (let i = 0; i <= 120; i++) { const xv = o.x0 + (o.x1 - o.x0) * i / 120, yv = f(xv); if (yv == null) continue; d += (d ? 'L' : 'M') + f1(X(xv)) + ' ' + f1(Y(clamp(yv, o.y0, o.y1))); } return el(svg, 'path', { d, fill: 'none', stroke: color, 'stroke-width': wdt, 'stroke-linejoin': 'round', 'stroke-dasharray': dash || 'none' }); };
  const cur = el(svg, 'line', { y1: y, y2: y + h, stroke: C.cream, 'stroke-width': 1, opacity: .5 });
  return { X, Y, line, dot: c => el(svg, 'circle', { r: 3, fill: c }), cursor: xv => set(cur, { x1: f1(X(xv)), x2: f1(X(xv)) }) };
}
function strip(svg, y0, h) {
  el(svg, 'rect', { x: 0, y: y0, width: 360, height: h, fill: C.road });
  el(svg, 'line', { x1: 0, x2: 360, y1: y0, y2: y0, stroke: '#55555a', 'stroke-width': 1.5 });
  el(svg, 'line', { x1: 0, x2: 360, y1: y0 + h, y2: y0 + h, stroke: '#55555a', 'stroke-width': 1.5 });
}

// ---------- coast, don't brake: lift early, speed bleeds off, a light squeeze at the end ----------
function coast(svg) {
  const D = 28, V = 40 / MPH, START = -262, S = 320 / 272, X = d => 20 + (d - START) * S;
  const stepper = (coastFirst, brakeA) => (st, t, dt) => {
    let a = 0, mode = st.mode;
    if (mode === 0 && (coastFirst ? true : st.d >= -2 - st.v * st.v / (2 * brakeA))) mode = coastFirst ? 4 : 1;
    if (mode === 4) { a = -0.6; if (st.v <= 12 / MPH && st.d >= -2 - st.v * st.v / (2 * brakeA)) mode = 1; else if (st.v <= 12 / MPH) a = 0; }
    if (mode === 1) { a = -brakeA; if (st.v <= 0.05) mode = 2; }
    const v = clamp(st.v + a * dt, 0, V);
    return { d: st.d + (st.v + v) / 2 * dt, v, a: mode === 2 ? 0 : a, mode, brk: mode === 1 ? brakeA / G : 0, bt: st.bt + (mode === 1 ? dt : 0) };
  };
  const RI = series(D, .02, stepper(true, 1.2), { d: START, v: V, a: 0, mode: 0, brk: 0, bt: 0 });
  const WR = series(D, .02, stepper(false, 3.4), { d: START, v: V, a: 0, mode: 0, brk: 0, bt: 0 });
  const LX = X(0);
  const rows = [['LIFT EARLY, COAST, SQUEEZE AT THE END', C.good, 30, RI, C.tang], ['HOLD 40, THEN BRAKE AT THE LINE', C.danger, 120, WR, '#9a9995']].map(([lab, col, y0, F, carCol]) => {
    text(svg, 14, y0 - 8, lab, col, 'la-ph');
    strip(svg, y0, 26);
    el(svg, 'line', { x1: LX, x2: LX, y1: y0, y2: y0 + 26, stroke: C.cream, 'stroke-width': 2.5 });
    el(svg, 'rect', { x: LX + 5, y: y0 - 19, width: 9, height: 17, rx: 2, fill: '#0B0B0C', stroke: '#444' });
    el(svg, 'circle', { cx: LX + 9.5, cy: y0 - 14.5, r: 3, fill: C.danger });
    const c = topCar(svg, carCol);
    const r = [ro(svg, 14, y0 + 42, 'SPEED', col), ro(svg, 96, y0 + 42, 'TO THE LINE'), ro(svg, 194, y0 + 42, 'SLOWING'), ro(svg, 282, y0 + 42, 'BRAKE')];
    return { F, c, r, y0 };
  });
  const ch = chart(svg, 14, 236, 332, 60, { x0: START, x1: 0, y0: 0, y1: 45, grid: [20, 40], yUnit: ' mph', label: 'SPEED BY DISTANCE TO THE LIGHT' });
  const trail = (F, d) => { for (let k = 0; k <= D / .02; k++) { const f = F(k * .02); if (f.d >= d) return f.v * MPH; } return null; };
  ch.line(d => trail(RI, d), C.good, 2.5); ch.line(d => trail(WR, d), C.danger, 1.8, '4 3');
  for (const d of [-250, -150, -50]) text(svg, ch.X(d), 308, d + ' m', C.dim, 'la-k', 'middle');
  text(svg, 346, 308, 'line', C.dim, 'la-k', 'end');
  const dR = ch.dot(C.good), dW = ch.dot(C.danger);
  const fin = (F) => F(D).bt, sq = (() => { for (let k = 0; k <= D / .02; k++) { const f = RI(k * .02); if (f.mode === 1) return f; } return RI(D); })();
  el(svg, 'line', { x1: ch.X(START), x2: ch.X(START), y1: 236, y2: 296, stroke: C.good, 'stroke-dasharray': '2 2' });
  text(svg, ch.X(START) + 4, 292, 'lift here', C.good, 'la-k');
  text(svg, ch.X(sq.d) - 3, ch.Y(sq.v * MPH) - 8, 'light squeeze', C.good, 'la-k', 'end');
  text(svg, 14, 328, 'Both stop at the line. Time on the brake:', C.dim, 'la-co');
  text(svg, 14, 344, 'coasting ' + fin(RI).toFixed(1) + ' s at 0.12 g', C.good, 'la-co');
  text(svg, 346, 344, 'late ' + fin(WR).toFixed(1) + ' s at 0.35 g', C.danger, 'la-co', 'end');
  return { D, keyT: 12, draw: t => {
    for (const L of rows) {
      const f = L.F(t);
      L.c.at(X(f.d) - 10, L.y0 + 13); L.c.brake(f.brk > .2 ? 1 : f.brk > 0 ? .45 : 0);
      L.r[0](Math.round(f.v * MPH) + ' mph'); L.r[1](Math.round(Math.max(0, -f.d)) + ' m');
      L.r[2](f.v < .05 ? 'stopped' : (-f.a / G).toFixed(2) + ' g'); L.r[3](Math.round(f.brk / .4 * 100) + '%');
    }
    const a = RI(t), b = WR(t);
    set(dR, { cx: f1(ch.X(a.d)), cy: f1(ch.Y(a.v * MPH)) }); set(dW, { cx: f1(ch.X(b.d)), cy: f1(ch.Y(b.v * MPH)) });
  } };
}

// ---------- smooth launches: roll on over two seconds vs stomp-and-lift ----------
function launch(svg) {
  const D = 10, S = 2.3;
  const thrR = t => seg(t, [[0, 0], [0.5, 0], [2.5, 22], [7, 22], [8.5, 9], [10, 9]]);
  const thrW = t => seg(t, [[0, 0], [0.5, 0], [0.7, 60], [2.6, 60], [2.8, 0], [4.4, 0], [4.6, 40], [5.4, 40], [5.6, 0], [6.6, 0], [6.8, 12], [10, 12]]);
  const sim = thr => series(D, .02, (st, t, dt) => { const p = thr(t); const tgt = p > 0 ? p / 100 * 6.5 - 0.05 * st.v : (st.v > 0 ? -0.8 : 0); const a = st.a + (tgt - st.a) * clamp(dt / 0.25, 0, 1); const v = Math.max(0, st.v + a * dt); return { x: st.x + v * dt, v, a, p }; }, { x: 0, v: 0, a: 0, p: 0 });
  const RI = sim(thrR), WR = sim(thrW);
  function sideCar(y0, color) {
    el(svg, 'line', { x1: 0, x2: 360, y1: y0, y2: y0, stroke: '#55555a', 'stroke-width': 1.5 });
    const g = el(svg, 'g'), body = el(g, 'g');
    el(body, 'path', { d: 'M-34 -6 L-34 -15 L-22 -16 L-12 -27 L14 -27 L24 -16 L34 -13 L34 -6 Z', fill: color });
    el(body, 'path', { d: 'M-9 -25 L11 -25 L19 -16 L-17 -16 Z', fill: '#0B0B0C', opacity: .55 });
    const head = el(body, 'circle', { cx: 2, cy: -19, r: 4.2, fill: C.cream });
    for (const wx of [-20, 21]) el(g, 'circle', { cx: wx, cy: -5, r: 5.5, fill: '#111113', stroke: C.muted, 'stroke-width': 1.5 });
    return (x, a) => { set(g, { transform: `translate(${f1(x)} ${y0})` }); set(body, { transform: `rotate(${f1(clamp(-a * 1.8, -8, 8))} 0 -6)` }); set(head, { cx: f1(2 - clamp(a * 2.2, -6, 6)) }); };
  }
  const rows = [['ROLL ON OVER 2 s, HOLD', C.good, 54, RI, C.tang], ['STOMP, LIFT, STOMP', C.danger, 150, WR, '#9a9995']].map(([lab, col, y0, F, cc]) => {
    text(svg, 14, y0 - 40, lab, col, 'la-ph');
    const car = sideCar(y0, cc);
    const r = [ro(svg, 14, y0 + 16, 'THROTTLE', col), ro(svg, 106, y0 + 16, 'SPEED'), ro(svg, 196, y0 + 16, 'ACCEL'), ro(svg, 278, y0 + 16, 'PASSENGER', col)];
    return { F, car, r, col };
  });
  text(svg, 14, 326, 'Car tilt and head movement drawn 5× bigger than life.', C.muted, 'la-k');
  const ch = chart(svg, 14, 232, 160, 62, { x0: 0, x1: D, y0: 0, y1: 60, grid: [20, 40], yUnit: '%', label: 'THROTTLE' });
  ch.line(thrR, C.good, 2.5); ch.line(thrW, C.danger, 1.6, '4 3');
  const ch2 = chart(svg, 186, 232, 160, 62, { x0: 0, x1: D, y0: 0, y1: 30, grid: [10, 20], yUnit: ' mph', label: 'SPEED' });
  ch2.line(t => RI(t).v * MPH, C.good, 2.5); ch2.line(t => WR(t).v * MPH, C.danger, 1.6, '4 3');
  text(svg, 14, 308, '0', C.dim, 'la-k'); text(svg, 174, 308, '10 s', C.dim, 'la-k', 'end');
  text(svg, 186, 308, '0', C.dim, 'la-k'); text(svg, 346, 308, '10 s', C.dim, 'la-k', 'end');
  return { D, keyT: 2.2, draw: t => {
    for (const R of rows) {
      const f = R.F(t), g = f.a / G;
      R.car(clamp(40 + f.x * S, 40, 330), f.a);
      R.r[0](Math.round(f.p) + '%'); R.r[1](Math.round(f.v * MPH) + ' mph');
      R.r[2]((g >= 0 ? '+' : '') + g.toFixed(2) + ' g');
      R.r[3](g > .25 ? 'jolted' : g < -.06 ? 'nods fwd' : 'still');
    }
    ch.cursor(t); ch2.cursor(t);
  } };
}

// ---------- slow before the corner: brake straight, steady arc, gas on the exit ----------
function corner(svg) {
  const S = 3, R = 25, Y0 = 46, X0 = 12, TI = 60, CX = X0 + TI * S, CY = Y0 + R * S, ARC = Math.PI * R / 2, END = TI + ARC + 34;
  const pos = s => {
    if (s <= TI) return [X0 + s * S, Y0, 0];
    if (s <= TI + ARC) { const th = (s - TI) / R; return [CX + R * S * Math.sin(th), CY - R * S * Math.cos(th), th * 180 / Math.PI]; }
    return [CX + R * S, CY + (s - TI - ARC) * S, 90];
  };
  // road
  const P = `M0 ${Y0} H${CX} A${R * S} ${R * S} 0 0 1 ${CX + R * S} ${CY} V${CY + 120}`;
  el(svg, 'path', { d: P, fill: 'none', stroke: C.road, 'stroke-width': 26 });
  el(svg, 'path', { d: P, fill: 'none', stroke: C.line, 'stroke-width': 1, 'stroke-dasharray': '8 8' });
  const V0 = 35 / MPH, VC = Math.sqrt(0.25 * G * R), VX = 30 / MPH;
  const mk = (brakeA, brakeAt) => series(16, .02, (st, t, dt) => {
    let a = 0;
    if (st.s >= brakeAt && st.v > VC + 0.01) a = -brakeA;
    else if (st.s > TI + ARC && st.v < VX) a = 1.2;
    const v = Math.max(VC * (st.s >= brakeAt && st.s < TI + ARC ? 1 : 0), Math.min(st.v + a * dt, V0));
    return { s: st.s + v * dt, v, a: v === st.v ? 0 : a };
  }, { s: 0, v: V0, a: 0 });
  const RI = mk(2.45, TI - (V0 * V0 - VC * VC) / (2 * 2.45)), WR = mk(4.4, 50);
  const zone = (s0, s1, col, lab, dy) => { const [a] = pos(s0), [b] = pos(s1); el(svg, 'rect', { x: a, y: Y0 - 13, width: b - a, height: 26, fill: col, opacity: .14 }); text(svg, (a + b) / 2, Y0 - 17 + dy, lab, col, 'la-k', 'middle'); };
  const b0 = TI - (V0 * V0 - VC * VC) / (2 * 2.45);
  zone(b0, TI, C.good, 'BRAKE HERE · WHEEL STRAIGHT', 0);
  el(svg, 'line', { x1: CX, x2: CX, y1: Y0 - 15, y2: Y0 + 15, stroke: C.gold, 'stroke-width': 2 });
  text(svg, CX - 4, Y0 + 27, 'TURN-IN', C.gold, 'la-k', 'end');
  text(svg, CX + R * S + 18, CY - 26, 'STEADY', C.dim, 'la-k'); text(svg, CX + R * S + 18, CY - 15, '17 mph', C.dim, 'la-k');
  text(svg, CX + R * S + 18, CY + 60, 'GAS ON', C.dim, 'la-k'); text(svg, CX + R * S + 18, CY + 71, 'THE EXIT', C.dim, 'la-k');
  const ghost = topCar(svg, C.danger, { ghost: true }), you = topCar(svg, C.tang);
  // g-balls: grip used, braking up, turning right
  const balls = [[50, C.tang, 'YOU'], [148, C.danger, 'LATE BRAKER']].map(([cx, col, lab]) => {
    const cy = 152, rr = 32, gS = rr / 0.8;
    el(svg, 'circle', { cx, cy, r: rr, fill: '#111113', stroke: '#2a2a2d' });
    el(svg, 'circle', { cx, cy, r: 0.3 * gS, fill: 'none', stroke: C.good, 'stroke-dasharray': '2 2', opacity: .7 });
    el(svg, 'line', { x1: cx - rr, x2: cx + rr, y1: cy, y2: cy, stroke: '#2a2a2d' }); el(svg, 'line', { x1: cx, x2: cx, y1: cy - rr, y2: cy + rr, stroke: '#2a2a2d' });
    text(svg, cx, cy - rr - 4, 'brake ↑', C.muted, 'la-k', 'middle'); text(svg, cx + rr - 2, cy + rr - 2, 'turn →', C.muted, 'la-k', 'end');
    text(svg, cx, cy + rr + 13, lab, col, 'la-ph', 'middle');
    const trail = el(svg, 'path', { fill: 'none', stroke: col, 'stroke-width': 1.2, opacity: .5 });
    const dot = el(svg, 'circle', { r: 4, fill: col });
    return { cx, cy, gS, trail, dot };
  });
  text(svg, 14, 92, 'GRIP · STAY IN THE GREEN RING', C.dim, 'la-k');
  const latG = f => (f.s > TI && f.s < TI + ARC) ? f.v * f.v / R / G : 0;
  const rows = [[RI, C.tang, 226, 'YOU'], [WR, C.danger, 262, 'LATE']].map(([F, col, y, w]) => ({ F, pk: 0, r: [ro(svg, 14, y, w + ' · SPEED', col), ro(svg, 106, y, 'BRAKE'), ro(svg, 172, y, 'SIDEWAYS'), ro(svg, 252, y, 'PEAK GRIP', col)] }));
  return { D: 13, keyT: 4.8, draw: t => {
    [[RI, you], [WR, ghost]].forEach(([F, c]) => { const f = F(t), [x, y, h] = pos(Math.min(f.s, END)); c.at(x, y, h); c.brake(f.a < -0.1 ? 1 : 0); });
    [RI, WR].forEach((F, i) => {
      const B = balls[i]; let d = '';
      for (let k = Math.max(0, t - 4); k <= t; k += .1) { const f = F(k); d += (d ? 'L' : 'M') + f1(B.cx + latG(f) * B.gS) + ' ' + f1(B.cy - Math.max(0, -f.a) / G * B.gS); }
      const f = F(t), lg = latG(f), bg = Math.max(0, -f.a) / G;
      set(B.trail, { d }); set(B.dot, { cx: f1(B.cx + lg * B.gS), cy: f1(B.cy - bg * B.gS) });
      let pk = 0; for (let k = 0; k <= t; k += .1) { const q = F(k); pk = Math.max(pk, Math.hypot(latG(q), Math.max(0, -q.a) / G)); }
      const r = rows[i].r; r[0](Math.round(f.v * MPH) + ' mph'); r[1](bg.toFixed(2) + ' g'); r[2](lg.toFixed(2) + ' g'); r[3](pk.toFixed(2) + ' g' + (pk > .32 ? ' !' : ''));
    });
  } };
}

const BUILD = { coast: [coast, 352, 'Speed by distance: lifting 262 m out and coasting bleeds speed off at about 0.06 g, then a light squeeze stops the car. Holding speed means braking hard at the line.'],
  launch: [launch, 334, 'Side view of two launches. Rolling on to about 20% throttle over two seconds pushes at 0.2 g and heads stay still. Stomping, lifting and stomping again throws heads back and forward.'],
  corner: [corner, 296, 'Top view of a right turn. You brake on the straight with the wheel straight, then hold 17 mph through the arc. The late braker brakes into the turn and uses far more grip.'] };

export function mountLessonArt(host, key) {
  const b = BUILD[key];
  if (!host || !b) return;
  const [build, h, label] = b;
  host.innerHTML = '';
  const svg = el(host, 'svg', { viewBox: `0 0 360 ${h}`, role: 'img', 'aria-label': label });
  const bar = document.createElement('div'); bar.className = 'la-scrub';
  bar.innerHTML = '<button type="button">Pause</button><button type="button" class="la-spd" aria-label="Animation speed">1×</button><input type="range" min="0" max="1000" value="0" aria-label="Scrub animation">';
  host.appendChild(bar);
  const { D, keyT, draw } = build(svg);
  const rm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [btn, spd] = bar.querySelectorAll('button'), sl = bar.querySelector('input');
  const st = { t: rm ? keyT : 0, playing: !rm, rate: 1 };
  const sync = () => { btn.textContent = st.playing ? 'Pause' : 'Play'; spd.textContent = (st.rate === 1 ? '1' : st.rate === .5 ? '½' : '¼') + '×'; sl.value = Math.round(st.t / D * 1000); };
  btn.onclick = () => { st.playing = !st.playing; sync(); };
  spd.onclick = () => { st.rate = st.rate === 1 ? .5 : st.rate === .5 ? .25 : 1; sync(); };
  sl.oninput = () => { st.playing = false; st.t = sl.value / 1000 * D; draw(st.t); sync(); };
  draw(st.t); sync();
  let last = performance.now();
  const loop = now => {
    if (!host.isConnected) return;
    const dt = Math.min(.1, (now - last) / 1000); last = now;
    if (st.playing) { st.t = (st.t + dt * st.rate) % D; draw(st.t); sl.value = Math.round(st.t / D * 1000); }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
