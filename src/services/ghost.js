/**
 * Ghost: a trip you repeat, against your own SMOOTHEST past run of it.
 *
 * Never time, never speed: the only number compared is pedal smoothness (0–100),
 * worked out the same way for every run from the GPS track alone. The drive
 * score is no good here (it has a speed bonus), and a drive whose motion sensor
 * or car reader happened to connect is graded on extra signals, so neither
 * would be a fair race.
 *
 * Same trip = same start, same end, same direction, same roads. One detour and
 * it isn't compared. Runs graded by an older scoring version aren't compared
 * either; they're re-graded if the drive still has its track.
 *
 * Roads (corridors.js) answer "how do I drive this street". They hold the whole
 * drive's score under a street name, so they can't tell one trip from another.
 * That's why trips are matched here, from the track itself. A small outline of
 * each run is kept because storage sheds old tracks.
 */
import {
  RESCORE_VERSION, GHOST_MIN_MILES, GHOST_END_M, GHOST_PATH_M, GHOST_DETOUR_M,
  GHOST_LENGTH_TOL, GHOST_MAX_RUNS, GHOST_CLOSE,
} from '../constants.js';
import { metersToMiles } from '../utils/math.js';
import { eligibleDrives, hasTrack } from './improvement.js';
import { analyzeDrive } from './scoring.js';
import { pruneDeleted } from './bosses.js';
import { cleanTrack, metersBetween } from './track.js';
import { distToSegment } from './streets.js';
import { streetAt } from './routing.js';
import { loadRuns, saveRuns } from './storage.js';

/** Pedal smoothness from GPS alone, or null when the car hardly moved. */
export function pedalSmoothness(samples){
  const s = samples.map(x => ({ t: x.t, speed: x.speed, la: x.la }));
  if (s.filter(x => (x.speed || 0) > 2).length < 10) return null;
  const v = analyzeDrive({ samples: s, events: [], durationMs: s[s.length - 1].t - s[0].t, distanceMeters: 0 }).dims.smoothness;
  return Number.isFinite(v) ? v : null;
}

/** Distance covered at each fix. Standing still adds nothing: at a red light the
 *  GPS wanders, and that would make the same trip look longer. */
function distances(track){
  const d = [0];
  for (let i = 1; i < track.length; i++){
    const still = Number.isFinite(track[i].speed) && track[i].speed < 1;
    d.push(d[i - 1] + (still ? 0 : metersBetween(track[i - 1], track[i])));
  }
  return d;
}

/** The route as evenly spaced points: [{lat, lon}]. */
function outline(track, dist){
  const len = dist[dist.length - 1], step = Math.max(80, len / 240), out = [];
  for (let m = 0, i = 1; m <= len; m += step){
    while (i < dist.length - 1 && dist[i] < m) i++;
    const span = dist[i] - dist[i - 1], f = span ? (m - dist[i - 1]) / span : 0;
    out.push({ lat: +(track[i - 1].lat + f * (track[i].lat - track[i - 1].lat)).toFixed(5),
               lon: +(track[i - 1].lon + f * (track[i].lon - track[i - 1].lon)).toFixed(5) });
  }
  const z = track[track.length - 1];
  out.push({ lat: +z.lat.toFixed(5), lon: +z.lon.toFixed(5) });
  return out;
}

/** Longest continuous piece of path `a` that isn't on path `b`, in metres. Both run
 *  the same way, so each point is looked for near the same place along `b`. */
function longestDetour(a, b){
  const reach = Math.ceil(b.length * 0.2) + 3;
  let run = 0, worst = 0;
  for (let i = 0; i < a.length; i++){
    const mid = Math.round(i / (a.length - 1) * (b.length - 1));
    let on = false;
    for (let k = 0; k <= reach && !on; k++) for (const j of k ? [mid - k, mid + k] : [mid]){
      if (j >= 1 && j < b.length && distToSegment(a[i], b[j - 1], b[j]) <= GHOST_PATH_M){ on = true; break; }
    }
    run = on ? 0 : run + (i ? metersBetween(a[i - 1], a[i]) : 0);
    worst = Math.max(worst, run);
  }
  return worst;
}

export function sameTrip(a, b){
  const pa = a.path, pb = b.path;
  if (Math.abs(a.len - b.len) > GHOST_LENGTH_TOL * Math.max(a.len, b.len)) return false;
  if (metersBetween(pa[0], pb[0]) > GHOST_END_M) return false;
  if (metersBetween(pa[pa.length - 1], pb[pb.length - 1]) > GHOST_END_M) return false;
  // Same way round: a loop driven backwards starts and ends in the same place.
  const at = (p, f) => p[Math.round(f * (p.length - 1))], slack = Math.max(400, 0.1 * Math.max(a.len, b.len));
  for (const f of [0.2, 0.4, 0.6, 0.8]) if (metersBetween(at(pa, f), at(pb, f)) > slack) return false;
  return longestDetour(pa, pb) <= GHOST_DETOUR_M && longestDetour(pb, pa) <= GHOST_DETOUR_M;
}

/** Grade a track in n equal stretches. */
function gradeStretches(track, dist, n){
  const len = dist[dist.length - 1], at = f => f >= 1 ? track.length - 1 : dist.findIndex(d => d >= f * len);
  return Array.from({ length: n }, (_, k) => pedalSmoothness(track.slice(at(k / n), at((k + 1) / n) + 1)));
}

/** A drive boiled down to what a race needs, or null if it can't be read. */
export function toRun(drive){
  const track = cleanTrack(drive.samples);
  if (track.length < 30) return null;
  const dist = distances(track), len = dist[dist.length - 1];
  if (metersToMiles(len) < GHOST_MIN_MILES) return null;
  // A track with real holes can't prove which road was taken.
  for (let i = 1; i < track.length; i++) if (track[i].t - track[i - 1].t > 15000 && dist[i] - dist[i - 1] > 300) return null;
  const sm = pedalSmoothness(track);
  if (sm == null) return null;
  return { t: drive.startTime, v: RESCORE_VERSION, sm, len: Math.round(len), path: outline(track, dist),
    // Cut both ways, so two runs either side of the cut-off can still be lined up.
    s4: gradeStretches(track, dist, 4), s6: gradeStretches(track, dist, 6) };
}

const smoothest = runs => runs.reduce((b, r) => !b || r.sm > b.sm ? r : b, null);

/** Runs grouped into trips, oldest run first in each. Only the current scoring version. */
function groupTrips(runs){
  const groups = [];
  for (const r of [...runs].sort((a, b) => a.t - b.t)){
    if (r.v !== RESCORE_VERSION) continue;
    const g = groups.find(x => sameTrip(x[0], r));
    if (g) g.push(r); else groups.push([r]);
  }
  return groups;
}

/** This run against the smoothest one before it: { t, sm, st } or null. */
function race(run, group){
  const ghost = smoothest(group.filter(r => r.t < run.t && sameTrip(r, run)));
  if (!ghost) return null;
  const k = metersToMiles(ghost.len) < 3 ? 's4' : 's6';
  return { t: ghost.t, sm: ghost.sm, st: run[k].map((you, i) => ({ you, ghost: ghost[k][i] })) };
}

// Drives that can't be read stay unreadable; don't walk them again every time.
const unreadable = new Set();

/** Pure: finished drives in, list of runs out (oldest first). */
export function advanceRuns(prev, drives){
  let runs = pruneDeleted(prev, drives || []);
  const current = new Set(runs.filter(r => r.v === RESCORE_VERSION).map(r => r.t));
  for (const d of eligibleDrives(drives)){
    const key = `${d.startTime}:${d.samples?.length}`;
    if (!hasTrack(d) || current.has(d.startTime) || unreadable.has(key)) continue;
    const run = toRun(d);
    if (!run){ unreadable.add(key); continue; }
    current.add(run.t);
    runs = runs.filter(r => r.t !== run.t);
    runs.push(run);
  }
  runs.sort((a, b) => a.t - b.t);
  if (runs.length > GHOST_MAX_RUNS){
    // Full: forget the oldest runs that aren't some trip's smoothest.
    const keep = new Set(groupTrips(runs).filter(g => g.length > 1).map(g => smoothest(g).t));
    let extra = runs.length - GHOST_MAX_RUNS;
    runs = runs.filter(r => keep.has(r.t) || extra-- <= 0).slice(-GHOST_MAX_RUNS);
  }
  return runs;
}

export function settleRuns(drives){
  const prev = loadRuns(), next = advanceRuns(prev, drives);
  if (next.length !== prev.length || next.some((r, i) => r.t !== prev[i].t || r.v !== prev[i].v)) saveRuns(next);
  return next;
}

/** Trips driven at least twice: [{ id, runs (newest first), best, latest, cmp, mi }]. */
export function repeatTrips(runs){
  return groupTrips(runs).filter(g => g.length >= 2).map(g => {
    const latest = g[g.length - 1];
    return { id: g[0].t, runs: [...g].reverse(), latest, best: smoothest(g), cmp: race(latest, g), mi: metersToMiles(latest.len) };
  }).sort((a, b) => b.latest.t - a.latest.t);
}

/** Where along the trip you gained or lost most: { gain, loss } stretch indexes or null. */
export function biggestSwings(cmp){
  const d = cmp.st.map((s, i) => ({ i, d: s.you == null || s.ghost == null ? 0 : s.you - s.ghost }));
  const hi = [...d].sort((a, b) => b.d - a.d)[0], lo = [...d].sort((a, b) => a.d - b.d)[0];
  return { gain: hi && hi.d >= GHOST_CLOSE ? hi.i : null, loss: lo && lo.d <= -GHOST_CLOSE ? lo.i : null };
}

/** 'record' | 'close' | 'behind' */
export const raceResult = (run, cmp) => run.sm > cmp.sm ? 'record' : cmp.sm - run.sm <= GHOST_CLOSE ? 'close' : 'behind';

export function ghostRecapLine(runs, drive){
  const group = groupTrips(runs).find(g => g.some(r => r.t === drive?.startTime));
  const r = group?.find(x => x.t === drive.startTime), cmp = r && race(r, group);
  if (!cmp) return null;
  const kind = raceResult(r, cmp), gap = cmp.sm - r.sm;
  const text = {
    record: `smoothest run yet, ${r.sm} (was ${cmp.sm})`,
    close:  gap ? `${gap} short of your smoothest run` : 'tied your smoothest run',
    behind: `${gap} short of your smoothest run`,
  }[kind];
  return { game: 'ghost', kind, title: 'Same trip', text, route: group[0].t };
}

/**
 * Street names for a trip's ends and its two biggest swings. Best effort:
 * { from, to, gain, loss }, any of them null.
 */
export async function nameTrip(trip, { lookup = streetAt } = {}){
  const p = trip.latest.path, n = trip.cmp ? trip.cmp.st.length : 0;
  const sw = trip.cmp ? biggestSwings(trip.cmp) : {};
  const at = f => p[Math.round(f * (p.length - 1))];
  const want = { from: at(0.03), to: at(0.97),
    gain: sw.gain == null ? null : at((sw.gain + 0.5) / n), loss: sw.loss == null ? null : at((sw.loss + 0.5) / n) };
  const names = await Promise.all(Object.values(want).map(x => x ? lookup(x.lat, x.lon).catch(() => null) : null));
  return Object.fromEntries(Object.keys(want).map((k, i) => [k, names[i]]));
}
