// Ghost: the trips you repeat (on Routes) and one trip's race page.
// Matching and grading live in services/ghost.js. Compares smoothness only.
import { state } from '../state.js';
import { escapeHtml } from '../utils/dom.js';
import { showScreen } from './router.js';
import { loadDrives } from '../services/storage.js';
import { settleRuns, repeatTrips, biggestSwings, raceResult, nameTrip } from '../services/ghost.js';

// { from, to, gain, loss } for this session. Keyed by the latest run too: a new
// run has its own best and worst stretches.
const names = new Map(), nameKey = t => `${t.id}:${t.latest.t}`;
const titleOf = t => {
  const n = names.get(nameKey(t));
  if (n?.from && n?.to && n.from !== n.to) return `${n.from} to ${n.to}`;
  return `Your ${t.mi.toFixed(1)} mi trip`;
};
const day = t => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

// One lookup per trip per session; a failed one isn't retried until next time.
function learnNames(trip, then){
  if (names.has(nameKey(trip))) return;
  names.set(nameKey(trip), {});
  nameTrip(trip).then(n => { names.set(nameKey(trip), n); if (n.from || n.to || n.gain || n.loss) then(); });
}

/** The "Trips you repeat" block at the top of Routes. */
export function tripsHtml(){
  const trips = repeatTrips(settleRuns(loadDrives()));
  const body = trips.length
    ? trips.map(t => `<button class="cor-card gh-card" data-trip="${t.id}">
        <span class="cor-card-left"><span class="cor-card-name">${escapeHtml(titleOf(t))}</span>
          <span class="cor-card-meta">${t.runs.length} runs · last ${day(t.latest.t)}</span></span>
        <span class="cor-card-right"><span class="cor-card-score">${t.best.sm}</span><span class="cor-card-lbl">smoothest</span></span>
      </button>`).join('')
    : `<div class="gh-none"><b>No repeat trips yet.</b> Drive the same trip twice, same way there, and you’ll race your own smoothest run. Never the clock.</div>`;
  return `<div class="gh-label">Trips you repeat</div>${body}`;
}
export function wireTrips(root){
  const trips = repeatTrips(settleRuns(loadDrives()));
  root.querySelectorAll('[data-trip]').forEach((b, i) => {
    b.addEventListener('click', () => openGhost(Number(b.dataset.trip)));
    const trip = trips.find(t => t.id === Number(b.dataset.trip));
    if (trip && i < 5) learnNames(trip, () => { b.querySelector('.cor-card-name').textContent = titleOf(trip); });
  });
}

export function openGhost(id){
  const el = document.getElementById('ghost-body');
  const trip = repeatTrips(settleRuns(loadDrives())).find(t => t.id === id);
  if (!el || !trip) return;
  showScreen('ghost');
  if (state.recording){ el.innerHTML = '<p class="rw-l-lock">Locked while you’re driving. Eyes up.</p>'; return; }
  draw(el, trip);
  learnNames(trip, () => {
    if (document.getElementById('screen-ghost')?.classList.contains('active') && el.dataset.trip === String(id)) draw(el, trip);
  });
}

const VERDICT = {
  record: ['New smoothest run', 'You beat your best self. This run is the ghost now.'],
  close:  ['Neck and neck', 'Too close to call. That’s you, consistently smooth.'],
  behind: ['Ghost wins this one', 'Your best run was smoother. Here’s where it got away.'],
};

function draw(el, trip){
  el.dataset.trip = trip.id;
  const r = trip.latest, cmp = trip.cmp;
  let html = `<h2 class="rw-l-title">${escapeHtml(titleOf(trip))}</h2>`;
  if (cmp){
    const [head, sub] = VERDICT[raceResult(r, cmp)], n = names.get(nameKey(trip)) || {}, sw = biggestSwings(cmp);
    const stretch = i => `Stretch ${i + 1} of ${cmp.st.length}`;
    const diff = i => Math.abs(cmp.st[i].you - cmp.st[i].ghost);
    const rows = [
      sw.gain != null && [n.gain || stretch(sw.gain), n.gain && stretch(sw.gain), `You ${diff(sw.gain)} smoother`, 'gh-up'],
      sw.loss != null && [n.loss || stretch(sw.loss), n.loss && stretch(sw.loss), `Ghost ${diff(sw.loss)} smoother`, 'gh-down'],
    ].filter(Boolean);
    html += `<p class="rw-l-sub"><b>${head}.</b> ${sub}</p>
      <div class="gh-two">
        <div class="rw-l-card"><span class="rw-l-fine">Latest · ${day(r.t)}</span><span class="gh-big">${r.sm}</span><span class="rw-l-fine">smoothness</span></div>
        <div class="rw-l-card"><span class="rw-l-fine">${raceResult(r, cmp) === 'record' ? 'Old ghost' : 'Ghost'} · ${day(cmp.t)}</span><span class="gh-big gh-gold">${cmp.sm}</span><span class="rw-l-fine">smoothness</span></div>
      </div>
      <div class="rw-l-card">${chart(cmp.st)}
        <div class="gh-legend"><span><i class="gh-you"></i>Latest run</span><span><i class="gh-gh"></i>Ghost</span></div></div>
      <div class="rw-l-card"><div class="rw-l-card-h">Where it changed</div>${rows.length
        ? rows.map(([a, b, v, c]) => `<div class="rw-l-row"><span>${escapeHtml(a)}${b ? `<small>${b}</small>` : ''}</span><span class="rw-l-num ${c}">${v}</span></div>`).join('')
        : '<p class="rw-l-sub">About even the whole way. No one spot decided it.</p>'}</div>`;
  } else html += '<p class="rw-l-sub">These runs aren’t close enough to race fairly. The next one will be.</p>';
  html += `<div class="rw-l-card"><div class="rw-l-card-h">Every run</div>${trip.runs.slice(0, 12).map(x =>
      `<div class="rw-l-row"><span>${day(x.t)}${x.t === trip.best.t ? '<small>Your smoothest</small>' : ''}</span><span class="rw-l-num">${x.sm}</span></div>`).join('')}</div>
    <p class="rw-l-fine">The number is pedal smoothness, 0 to 100. Not your drive score, and never time or speed. Only runs along the same roads, the same way, are compared.</p>`;
  el.innerHTML = html;
}

/** Smoothness by stretch, start to finish: you against the ghost. */
function chart(st){
  const vals = st.flatMap(s => [s.you, s.ghost]).filter(v => v != null);
  if (!vals.length) return '<p class="rw-l-sub">Not enough moving road to chart this one.</p>';
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 5) / 10) * 10), X = i => 34 + (i + 0.5) / st.length * 280, Y = v => 130 - (v - lo) / (100 - lo || 1) * 110;
  const line = k => st.map((s, i) => s[k] == null ? null : `${X(i).toFixed(1)},${Y(s[k]).toFixed(1)}`).filter(Boolean).join(' ');
  const dots = (k, c) => st.map((s, i) => s[k] == null ? '' : `<circle cx="${X(i)}" cy="${Y(s[k])}" r="4" fill="${c}"/>`).join('');
  return `<svg class="gh-chart" viewBox="0 0 320 156" role="img" aria-label="Smoothness by stretch, latest run against the ghost">
    ${[100, lo].map(v => `<line x1="30" x2="316" y1="${Y(v)}" y2="${Y(v)}" stroke="#232325"/><text x="26" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    <polyline points="${line('ghost')}" fill="none" stroke="#FFB23D" stroke-width="7" stroke-opacity=".75" stroke-dasharray="9 7"/>${dots('ghost', '#FFB23D')}
    <polyline points="${line('you')}" fill="none" stroke="#F2F1EE" stroke-width="3"/>${dots('you', '#F2F1EE')}
    <text x="34" y="152">Start</text><text x="316" y="152" text-anchor="end">Finish</text></svg>`;
}
