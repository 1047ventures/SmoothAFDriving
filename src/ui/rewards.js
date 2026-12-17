import { loadDrives } from '../services/storage.js';
import { drivePoints } from '../services/points.js';
import { state } from '../state.js';
import { escapeHtml } from '../utils/dom.js';
import { renderBossCard } from './boss.js';
import { openSheet, closeSheet } from './rewardsSheet.js';
import { mountLessonArt } from './lessonArt.js';
import { settleBosses, bossPoints } from '../services/bosses.js';
import {
  HABITS, habitByKey, habitStatus, settleDrills, startDrill, drillPoints,
  DRILL_DRIVES, DRILL_PASS_NEEDED, DRILL_MIN_MILES, DRILL_BONUS,
} from '../services/drills.js';

// Milestones are smooth-mile badges — honest achievements, nothing redeemable
// yet. Each label is what you become at that many smooth miles.
const MILESTONES = [
  { mi: 10,   label: 'Smooth Starter' },
  { mi: 50,   label: 'Rolling Clean' },
  { mi: 100,  label: 'Century Smooth' },
  { mi: 250,  label: 'Glass of Water' },
  { mi: 500,  label: 'Smooth Operator' },
  { mi: 1000, label: 'Smooth AF Legend' },
];

const fmtMi = mi => mi >= 100 ? Math.round(mi).toLocaleString() : mi.toFixed(1);

export function renderRewards(){
  closeSheet();
  const drives = loadDrives().filter(d => d.score != null);
  const drills = settleDrills(drives);
  const bosses = settleBosses(loadDrives());
  const per = drives.map(d => d.points ?? drivePoints(d));
  // Drill and boss points sit beside drive points in the total — never inside a drive.
  const points   = per.reduce((s, p) => s + p.total, 0) + drillPoints(drills) + bossPoints(bosses);
  const smoothMi = per.reduce((s, p) => s + p.smoothMi, 0);
  const totalMi  = per.reduce((s, p) => s + p.totalMi, 0);
  const smoothPct = totalMi > 0 ? Math.round(smoothMi / totalMi * 100) : 0;

  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  set('rw-points', points.toLocaleString());
  set('rw-smooth-mi', fmtMi(smoothMi));
  set('rw-smooth-pct', smoothPct + '%');

  // Next smooth-mile milestone
  const fillEl = document.getElementById('rw-progress-fill');
  const nextIdx = MILESTONES.findIndex(m => smoothMi < m.mi);
  if (nextIdx >= 0){
    const prev = nextIdx > 0 ? MILESTONES[nextIdx - 1].mi : 0;
    const next = MILESTONES[nextIdx];
    const pct  = Math.min(100, Math.round((smoothMi - prev) / (next.mi - prev) * 100));
    set('rw-closest-label', `${fmtMi(next.mi - smoothMi)} smooth mi to go`);
    set('rw-closest-reward', next.label);
    if (fillEl) fillEl.style.width = pct + '%';
  } else {
    set('rw-closest-label', 'Every milestone unlocked');
    set('rw-closest-reward', MILESTONES[MILESTONES.length - 1].label);
    if (fillEl) fillEl.style.width = '100%';
  }

  renderBossCard(bosses);
  renderHabits(drills);

  // Recent drives — what each one banked, with earned drills and beaten bosses mixed in by date
  const actList = document.getElementById('rw-activity-list');
  if (actList){
    const gameRows = [
      ...Object.entries(drills.earned).map(([k, e]) => ({ at: e.at, bonus: e.bonus, won: `Drill · ${habitByKey(k)?.title || k}`, why: 'habit earned · drill points' })),
      ...bosses.beaten.map(b => ({ at: b.at, bonus: b.bonus, won: `Boss · ${b.name || 'Your repeat spot'}`, why: 'boss beaten · boss points' })),
    ];
    const recent = [...drives.map((d, i) => ({ d, i, at: d.startTime })), ...gameRows]
      .sort((a, b) => b.at - a.at).slice(0, 8);
    actList.innerHTML = recent.length ? recent.map(({ d, i, won, why, at, bonus: gameBonus }) => {
      if (won){
        return `<div class="rw-activity-row">
        <div>
          <div class="rw-activity-main">${escapeHtml(won)}</div>
          <div class="rw-activity-sub">${new Date(at).toLocaleDateString([], {weekday:'short', month:'short', day:'numeric'})} · ${why}</div>
        </div>
        <div class="rw-activity-pts rw-drill-pts">+${gameBonus}</div>
      </div>`;
      }
      const p = per[i];
      const when = new Date(d.startTime);
      const bonus = p.bonus > 0 ? ` · +${p.bonus} on-time bonus` : '';
      const traffic = p.traffic > 0 ? ` · +${p.traffic} traffic bonus` : '';
      return `<div class="rw-activity-row">
        <div>
          <div class="rw-activity-main">${when.toLocaleDateString([], {weekday:'short', month:'short', day:'numeric'})}</div>
          <div class="rw-activity-sub">${p.smoothMi.toFixed(1)} of ${p.totalMi.toFixed(1)} mi smooth${bonus}${traffic}</div>
        </div>
        <div class="rw-activity-pts rw-earned">+${p.total}</div>
      </div>`;
    }).join('')
    : '<div class="rw-activity-sub" style="padding:16px 0">Your first smooth mile earns 10 points.</div>';
  }
}

// ── Habits: Lesson → Drill → Proof ───────────────────────────────────────────
// The lesson copy lives here (it's what the driver reads); the grading lives in
// services/drills.js. Lessons only open while parked.

const LESSONS = {
  coast: {
    why: 'Most braking is just being late. See it coming, lift early, and let the car slow itself.',
    how: ['Keep a 3-second gap. Count it off a sign.',
          'Red light ahead? Lift now and coast it in.',
          'Brake lights up ahead? Same deal. You’ve got room.'],
  },
  launch: {
    why: 'Stomping off the line buys you nothing but a lurch. The car up ahead sets your pace anyway.',
    how: ['Heel on the floor, press through the ball of your foot: a few degrees of ankle.',
          'Build to about a fifth of the pedal over two seconds, then hold it there.',
          'Green light? Look both ways first, then roll on. No drag races.'],
  },
  corner: {
    why: 'Braking mid-turn is what throws your passengers into the door. Do the slowing on the straight.',
    how: ['Brake before the turn, while the wheel is still straight.',
          'Off the brake as you turn in. Hold a steady speed through it.',
          'Squeeze back on the gas once you can see the exit.'],
  },
};

const HABIT_ICON = `<svg viewBox="0 0 40 40" aria-hidden="true"><polygon points="20,2 37,11 37,29 20,38 3,29 3,11" fill="currentColor" opacity=".9"/><polygon points="20,7 32,14 32,26 20,33 8,26 8,14" fill="#161618"/><path d="M12 26c4-1 6-3 8-7s5-6 9-7" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`;

const fmtDay = t => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

function tileStatus(st, key){
  const s = habitStatus(st, key);
  if (s === 'earned') return { cls: 'earned', text: 'Earned' };
  if (s === 'active'){
    const r = st.active.results, p = r.filter(x => x.pass).length;
    return { cls: 'prog', text: `${p} of ${DRILL_PASS_NEEDED} passed` };
  }
  if (s === 'missed') return { cls: 'missed', text: 'Missed · try again' };
  return { cls: 'new', text: 'Start lesson' };
}

function renderHabits(st){
  const el = document.getElementById('rw-habits');
  if (!el) return;
  const earned = HABITS.filter(h => st.earned[h.key]).length;
  const cnt = document.getElementById('rw-habits-count');
  if (cnt) cnt.textContent = `${earned} of ${HABITS.length} earned`;
  el.innerHTML = HABITS.map(h => {
    const t = tileStatus(st, h.key);
    return `<button class="rw-hab rw-hab--${t.cls}" data-habit="${h.key}">
      <span class="rw-hab-ico">${HABIT_ICON}</span>
      <span class="rw-hab-t">${escapeHtml(h.title)}</span>
      <span class="rw-hab-s">${t.text}</span>
    </button>`;
  }).join('');
  el.querySelectorAll('[data-habit]').forEach(b => b.onclick = () => openLesson(b.dataset.habit));
}

function targetRows(h, d){
  const what = d.minTier === 1 ? `${h.noun[0].toUpperCase()}${h.noun.slice(1)}, even mild ones` : `Hard ${h.noun}`;
  const rows = [[`${what}, per 10 mi`, `${d.target.toFixed(1)} or fewer`]];
  if (d.brakeMin != null) rows.push(['Braking score', `${d.brakeMin}+`]);
  return rows.map(([k, v]) => `<div class="rw-l-row"><span>${k}</span><span class="rw-l-num">${v}</span></div>`).join('');
}

function drillTrack(results){
  const cells = [];
  for (let i = 0; i < DRILL_DRIVES; i++){
    const r = results[i];
    if (r) cells.push(`<div class="rw-l-step ${r.pass ? 'is-pass' : 'is-miss'}"><span class="rw-l-step-l">Drive ${i + 1}</span><span class="rw-l-step-v">${r.pass ? 'Passed' : 'Missed'}</span><span class="rw-l-fine">${r.rate == null ? '' : r.rate.toFixed(1) + ' / 10 mi'}</span></div>`);
    else if (i === results.length) cells.push(`<div class="rw-l-step is-now"><span class="rw-l-step-l">Drive ${i + 1}</span><span class="rw-l-step-v">Next</span><span class="rw-l-fine">${DRILL_MIN_MILES}+ mi</span></div>`);
    else cells.push(`<div class="rw-l-step"><span class="rw-l-step-l">Drive ${i + 1}</span><span class="rw-l-step-v">—</span><span class="rw-l-fine">Waiting</span></div>`);
  }
  return `<div class="rw-l-track">${cells.join('')}</div>`;
}

function proofTable(h, results){
  const brake = results.some(r => r.braking != null) && h.event === 'brake';
  return `<table class="rw-l-proof"><thead><tr><th>The proof</th><th>/10 mi</th>${brake ? '<th>Braking</th>' : ''}<th>Score</th></tr></thead><tbody>${
    results.map(r => `<tr class="${r.pass ? '' : 'is-miss'}"><td>${fmtDay(r.t)}</td><td>${r.rate == null ? '–' : r.rate.toFixed(1)}</td>${brake ? `<td>${r.braking ?? '–'}</td>` : ''}<td>${r.score ?? '–'}</td></tr>`).join('')
  }</tbody></table>`;
}

export function openLesson(key){
  const h = habitByKey(key), L = LESSONS[key];
  if (!h || !L) return;
  const st = settleDrills(loadDrives());
  const status = habitStatus(st, key);
  const driving = !!state.recording;
  const other = st.active && st.active.habit !== key ? st.active : null;
  const passed = status === 'active' ? st.active.results.filter(r => r.pass).length : 0;

  let body = '';
  if (status === 'earned'){
    const e = st.earned[key];
    body = `<div class="rw-l-proofhead">
        <span class="rw-l-badge">${HABIT_ICON}</span>
        <div><div class="rw-l-chip rw-l-chip--gold">Habit earned</div><div class="rw-l-bonus">+${e.bonus} points</div></div>
      </div>
      ${e.results?.length ? proofTable(h, e.results) : ''}
      <p class="rw-l-fine">Those drive scores are untouched. The badge just shows you earned it.</p>`;
  } else if (status === 'active'){
    const r = st.active.results;
    body = `<div class="rw-l-h2">Drill in progress</div>
      <p class="rw-l-sub">Just drive like normal. We’ll watch the ${h.noun}.</p>
      ${drillTrack(r)}
      <div class="rw-l-meta"><span>${passed} of ${DRILL_PASS_NEEDED} passes needed</span><span>${r.length} of ${DRILL_DRIVES} drives</span></div>
      <div class="rw-l-bar"><i style="width:${Math.round(passed / DRILL_PASS_NEEDED * 100)}%"></i></div>
      <div class="rw-l-card"><div class="rw-l-card-h">Pass target, per drive</div>${targetRows(h, st.active)}
        <p class="rw-l-fine">Set from your own recent drives. Miss one? The next drive counts instead.</p></div>
      <p class="rw-l-fine">Your 0–100 drive score works exactly the same during a drill.</p>`;
  } else {
    const again = status === 'missed';
    const lastR = again ? st.last.results : [];
    body = `${again ? `<div class="rw-l-card rw-l-card--miss"><div class="rw-l-card-h">Last try: ${lastR.filter(r => r.pass).length} of ${DRILL_PASS_NEEDED} passed</div><p class="rw-l-fine">Close enough to go again. Same target style, set fresh from your latest drives.</p></div>` : ''}
      ${driving
        ? `<p class="rw-l-lock">Lessons lock while you’re driving. Eyes up. This’ll be here when you park.</p>`
        : `<button class="rw-l-btn" id="rw-l-start">${other ? 'Start this drill instead' : again ? 'Try the drill again' : 'Start the drill'}</button>
           <p class="rw-l-fine rw-l-center">${other
              ? `Swaps out your ${escapeHtml(habitByKey(other.habit).title)} drill (${other.results.length} of ${DRILL_DRIVES} drives in).`
              : `Your next ${DRILL_DRIVES} drives over ${DRILL_MIN_MILES} mi count. Pass ${DRILL_PASS_NEEDED} to earn it, plus ${DRILL_BONUS} points.`}</p>`}`;
  }

  openSheet(status === 'active' ? 'Drill' : status === 'earned' ? 'Habit' : 'Lesson', `
      ${status === 'earned' ? '' : '<span class="rw-l-chip rw-l-chip--ok">Only while parked</span>'}
      <h2 class="rw-l-title" id="rw-lesson-title">${escapeHtml(h.title)}</h2>
      ${status === 'active' ? '' : `<p class="rw-l-sub">${L.why}</p>
      <div class="rw-l-art" id="rw-l-art"></div>
      <ol class="rw-l-pts">${L.how.map((t, i) => `<li><b>${i + 1}</b><span>${t}</span></li>`).join('')}</ol>`}
      ${body}`);
  mountLessonArt(document.getElementById('rw-l-art'), key);
  const start = document.getElementById('rw-l-start');
  if (start) start.onclick = () => {
    if (state.recording) return;
    startDrill(key, loadDrives());
    renderRewards();
    openLesson(key);
  };
}
