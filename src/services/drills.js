/**
 * Drills — the "Lesson → Drill → Proof" learning loop.
 *
 * A drill is the driver's next DRILL_DRIVES qualifying drives, each graded
 * pass/fail on one habit against a target set from their OWN recent drives.
 * Pass DRILL_PASS_NEEDED and the habit is earned, with a fixed points bonus.
 *
 * Hard rule: this only reads finished drives. It never touches the 0–100 drive
 * score, scoring.js, or the drive objects themselves. Bonus points live here,
 * beside the drive points, and are labelled as drill points.
 *
 * The event rates reuse improvement.js (eventRate / countEvents / hasEvents) so
 * "hard brakes per 10 mi" means exactly the same thing on every screen.
 */
import { metersToMiles } from '../utils/math.js';
import {
  DRILL_DRIVES, DRILL_PASS_NEEDED, DRILL_MIN_MILES, DRILL_BASELINE_N, DRILL_BASELINE_MIN,
  DRILL_MARGIN, DRILL_FLOOR, DRILL_BRAKE_DIM_CAP, DRILL_BRAKE_DIM_DEFAULT, DRILL_BONUS,
} from '../constants.js';
import { eventRate, hasEvents, hasTrack } from './improvement.js';
import { loadDrills, saveDrills } from './storage.js';

// The habits. `event` is the detector event type the drill counts.
export const HABITS = [
  { key: 'coast',  event: 'brake', title: 'Coast, don’t brake', noun: 'brakes' },
  { key: 'launch', event: 'accel', title: 'Smooth launches',     noun: 'launches' },
  { key: 'corner', event: 'turn',  title: 'Slow before the corner', noun: 'sharp turns' },
];
export const habitByKey = k => HABITS.find(h => h.key === k) || null;

const miles = d => metersToMiles(d?.distanceMeters || 0);
const median = a => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A drive that can prove (or disprove) a habit: real, scored, tracked, ≥ 2 mi. */
export function qualifies(d){
  return !!d && d.score != null && !d.simulated && hasTrack(d) && hasEvents(d)
    && miles(d) >= DRILL_MIN_MILES;
}

/** One drive's events per 10 mi — the same pooled formula, over one drive. */
export function driveRate(d, type, minTier){
  return eventRate(type, { minTier, minDrives: 1, minMiles: 0 })([d])?.rate ?? null;
}

/**
 * The target, set from the driver's own recent qualifying drives (newest-first,
 * as stored, all started before the drill).
 *
 * - Counts hard events (tier 2+). A driver whose usual rate is already at the
 *   floor would pass that by default, so for them the drill counts the mild
 *   ones too (tier 1+) — the next level of the same habit.
 * - Target rate = the easier of "30% under your usual" and "under 1 per 10 mi".
 *   Median per drive, not pooled: one noisy drive can't make the target soft.
 * - Coast, don't brake also needs a braking score at your usual, capped at 90.
 */
export function drillTarget(habit, drives, before = Infinity){
  const h = typeof habit === 'string' ? habitByKey(habit) : habit;
  const base = (drives || []).filter(d => qualifies(d) && (d.startTime || 0) < before)
    .sort((x, y) => y.startTime - x.startTime)
    .slice(0, DRILL_BASELINE_N);
  let minTier = 2, target = DRILL_FLOOR, usual = null;
  if (base.length >= DRILL_BASELINE_MIN){
    const hard = median(base.map(d => driveRate(d, h.event, 2)));
    if (hard <= DRILL_FLOOR) minTier = 1;
    usual = minTier === 2 ? hard : median(base.map(d => driveRate(d, h.event, 1)));
    target = Math.max(DRILL_FLOOR, usual * (1 - DRILL_MARGIN));
  }
  let brakeMin = null;
  if (h.event === 'brake'){
    const dims = base.map(d => d.dims?.braking).filter(Number.isFinite);
    brakeMin = dims.length >= DRILL_BASELINE_MIN
      ? Math.round(Math.min(median(dims), DRILL_BRAKE_DIM_CAP))
      : DRILL_BRAKE_DIM_DEFAULT;
  }
  return { minTier, target: Math.round(target * 10) / 10, usual, brakeMin, baselineN: base.length };
}

/**
 * Grade one drive against a drill's frozen target. Returns null when the drive
 * can't say anything (a coast drill with no braking score, e.g. a failed sensor
 * read) — that drive just doesn't count, rather than costing the driver a slot.
 */
export function gradeDrive(drill, d){
  const h = habitByKey(drill.habit);
  const rate = driveRate(d, h.event, drill.minTier);
  const braking = Number.isFinite(d.dims?.braking) ? Math.round(d.dims.braking) : null;
  if (rate == null || (drill.brakeMin != null && braking == null)) return null;
  let pass = rate != null && rate <= drill.target + 1e-3;
  if (drill.brakeMin != null) pass = pass && braking != null && braking >= drill.brakeMin;
  return { t: d.startTime, pass, rate: rate == null ? null : Math.round(rate * 10) / 10,
           braking, mi: Math.round(miles(d) * 10) / 10, score: d.score };
}

/** 'earned' | 'missed' | null (still going) — decided as soon as the maths is. */
export function drillOutcome(results){
  const passed = results.filter(r => r.pass).length;
  const failed = results.length - passed;
  if (passed >= DRILL_PASS_NEEDED) return 'earned';
  if (failed > DRILL_DRIVES - DRILL_PASS_NEEDED) return 'missed';
  return null;
}

/** A fresh drill for this habit, target frozen from the drives so far. */
export function newDrill(habitKey, drives, now = Date.now()){
  const t = drillTarget(habitKey, drives, now);
  return { habit: habitKey, startedAt: now, minTier: t.minTier, target: t.target,
           usual: t.usual, brakeMin: t.brakeMin, results: [] };
}

/**
 * Grade any new qualifying drives into the active drill, settle it if decided.
 * Pure: returns the next drills state (and whether it changed). Results are
 * frozen as they're graded — storage later sheds old drives' tracks, which must
 * not rewrite a drill that already happened.
 */
export function advanceDrills(st, drives, now = Date.now()){
  const a = st.active;
  if (!a) return { state: st, changed: false };
  // Old or corrupt saved state (unknown habit, no results) — drop it, don't crash.
  if (!habitByKey(a.habit) || !Array.isArray(a.results) || !Number.isFinite(a.target)){
    return { state: { ...st, active: null }, changed: true };
  }
  const seen = new Set(a.results.map(r => r.t));
  const fresh = (drives || [])
    .filter(d => qualifies(d) && (d.startTime || 0) > a.startedAt)
    .filter(d => !seen.has(d.startTime) && seen.add(d.startTime))   // dedupe repeats
    .sort((x, y) => x.startTime - y.startTime);
  if (!fresh.length) return { state: st, changed: false };

  const results = [...a.results];
  for (const d of fresh){
    if (drillOutcome(results)) break;
    const g = gradeDrive(a, d);
    if (g) results.push(g);
  }
  const outcome = drillOutcome(results);
  if (!outcome) return { state: { ...st, active: { ...a, results } }, changed: true };

  const done = { ...a, results, outcome, at: now };
  const earned = { ...st.earned };
  if (outcome === 'earned' && !earned[a.habit]){
    earned[a.habit] = { at: now, bonus: DRILL_BONUS, results };
  }
  return { state: { active: null, earned, last: done }, changed: true };
}

// ── Storage-backed helpers (no DOM) ─────────────────────────────────────────

export function startDrill(habitKey, drives){
  const st = loadDrills();
  st.active = newDrill(habitKey, drives);
  saveDrills(st);
  return st;
}

/** Catch the drill up with finished drives; returns the current state. */
export function settleDrills(drives){
  const { state, changed } = advanceDrills(loadDrills(), drives);
  if (changed) saveDrills(state);
  return state;
}

/** Bonus points earned from drills — added beside drive points, never into them. */
export function drillPoints(st = loadDrills()){
  return Object.values(st.earned || {}).reduce((s, e) => s + (e.bonus || 0), 0);
}

/** Where a habit stands: 'earned' | 'active' | 'missed' | 'new'. */
export function habitStatus(st, key){
  if (st.earned?.[key]) return 'earned';
  if (st.active?.habit === key) return 'active';
  if (st.last?.habit === key && st.last.outcome === 'missed') return 'missed';
  return 'new';
}

/**
 * The recap's one line for a drive, or null. Shown when this drive was graded
 * in the running or just-settled drill, or — on the newest drive only — when a
 * drill is running and this drive didn't count.
 */
export function drillRecapLine(st, drive, isNewest){
  const t = drive?.startTime;
  const pick = (dr) => dr && dr.results?.find(r => r.t === t);
  const a = st.active, last = st.last;
  const passes = r => r.filter(x => x.pass).length;
  if (a && pick(a)){
    const g = pick(a), p = passes(a.results);
    return { game: 'drill', kind: g.pass ? 'passed' : 'missed', habit: a.habit, title: habitByKey(a.habit)?.title || a.habit,
             text: `${g.pass ? 'passed' : 'missed'} · ${p} of ${DRILL_PASS_NEEDED} passes so far` };
  }
  if (last && pick(last)){
    const title = habitByKey(last.habit)?.title || last.habit;
    return last.outcome === 'earned'
      ? { game: 'drill', kind: 'earned', habit: last.habit, title, text: `habit earned · +${DRILL_BONUS} points` }
      : { game: 'drill', kind: 'missedRound', habit: last.habit, title, text: `missed this round · go again` };
  }
  if (a && isNewest && (t || 0) > a.startedAt){
    return { game: 'drill', kind: 'skipped', habit: a.habit, title: habitByKey(a.habit)?.title || a.habit,
             text: `this one didn’t count${miles(drive) < DRILL_MIN_MILES ? ` (under ${DRILL_MIN_MILES} mi)` : ''} · ${passes(a.results)} of ${DRILL_PASS_NEEDED} passes so far` };
  }
  return null;
}

export { DRILL_DRIVES, DRILL_PASS_NEEDED, DRILL_MIN_MILES, DRILL_BONUS };
