/**
 * Bosses: a spot where this driver keeps braking hard, beaten by driving
 * through it three times without needing to.
 *
 * - FIND: hard brakes (tier 2+) clustered by place AND direction of travel,
 *   seen on 3+ separate drives. No repeat spot, no boss. We never invent one.
 * - BEAT: 3 separate later drives whose GPS track proves they went through the
 *   spot the same way with no hard brake there. Skipping it counts as nothing.
 * - A hard brake there is sometimes exactly right, so a miss costs nothing: no
 *   points, no lost passes.
 *
 * Brakes are remembered as small spots because storage sheds old GPS tracks.
 * This list stays on this phone (the drives themselves sync as before). The 0–100 score is never touched.
 */
import {
  BOSS_MIN_DRIVES, BOSS_PASSES, BOSS_RADIUS_M, BOSS_MISS_RADIUS_M, BOSS_MAX_ANGLE,
  BOSS_WINDOW_DAYS, BOSS_BONUS, BOSS_MIN_HISTORY, MAX_STORED_DRIVES,
} from '../constants.js';
import { eligibleDrives, hasEvents, hasTrack } from './improvement.js';
import { loadBosses, saveBosses } from './storage.js';
import { angleDiff, cleanTrack, headingInto, indexAway, metersBetween, passesThrough } from './track.js';
import { streetAt } from './routing.js';

const DAY = 86400000;
const readable = d => hasTrack(d) && hasEvents(d) && cleanTrack(d.samples).length >= 20;

/** One entry per hard brake, with the direction the car was going. */
export function hardBrakeSpots(drive){
  const track = cleanTrack(drive.samples);
  return (drive.events || [])
    .filter(e => e?.type === 'brake' && (e.tier ?? 2) >= 2 && Number.isFinite(e.lat) && Number.isFinite(e.lon))
    .map(e => ({ t: drive.startTime, lat: e.lat, lon: e.lon, h: headingInto(track, e.t), et: e.t }))
    .filter(s => s.h != null);
}

const sameSpot = (a, b, radius) =>
  metersBetween(a, b) <= radius && angleDiff(a.h, b.h) <= BOSS_MAX_ANGLE;

/** The spot braked hard at on the most separate drives, or null. */
export function findBoss(spots, beaten = [], now = Date.now()){
  const live = spots.filter(s => now - s.t <= BOSS_WINDOW_DAYS * DAY
    // A beaten spot stays retired for a full window. Bringing it straight back
    // would pay people to brake hard there again.
    && !beaten.some(b => s.t <= b.at + BOSS_WINDOW_DAYS * DAY && sameSpot(s, b, BOSS_RADIUS_M * 2)));
  let best = null;
  for (const c of live){
    const near = live.filter(s => sameSpot(s, c, BOSS_RADIUS_M));
    const drives = new Set(near.map(s => s.t)).size;
    const latest = Math.max(...near.map(s => s.t));
    if (drives < BOSS_MIN_DRIVES) continue;
    if (!best || drives > best.drives || (drives === best.drives && latest > best.latest)){
      best = { lat: c.lat, lon: c.lon, h: c.h, t: c.t, et: c.et, drives, latest };
    }
  }
  return best;
}

/** 'clean' | 'miss' | null (the drive never went through it that way). */
export function gradePass(boss, drive){
  const braked = (drive.events || []).some(e => {
    if (e?.type !== 'brake' || (e.tier ?? 2) < 2 || !Number.isFinite(e.lat) || !Number.isFinite(e.lon)) return false;
    if (metersBetween(e, boss) > BOSS_MISS_RADIUS_M) return false;
    const h = headingInto(cleanTrack(drive.samples), e.t);
    return h == null || angleDiff(h, boss.h) <= BOSS_MAX_ANGLE;
  });
  if (!passesThrough(cleanTrack(drive.samples), boss, { maxAngle: BOSS_MAX_ANGLE })) return null;
  return braked ? 'miss' : 'clean';
}

/** Track around the brake, kept so the street can still be looked up later. */
function snippet(drive, et){
  return cleanTrack(drive?.samples).filter(s => Math.abs(s.t - et) <= 20000)
    .map(s => ({ lat: s.lat, lon: s.lon, t: s.t }));
}

/**
 * Drop what came from drives the driver has since deleted. `drives` must be the
 * whole stored list: once it's full, the oldest fall off it without being
 * deleted, so anything older than the list is kept then.
 */
export function pruneDeleted(items, drives){
  const kept = new Set(drives.map(d => d.startTime));
  const oldest = drives.length >= MAX_STORED_DRIVES ? Math.min(...kept) : -Infinity;
  return items.filter(x => x.t < oldest || kept.has(x.t));
}

/** Pure: feed finished drives in, get the next state out. */
export function advanceBosses(prev, drives, now = Date.now()){
  const all = eligibleDrives(drives);
  const st = { ...prev, spots: pruneDeleted(prev.spots, drives || []), seen: [...prev.seen], log: [...prev.log],
               beaten: [...prev.beaten], active: prev.active && { ...prev.active, passes: [...prev.active.passes] } };
  const seen = new Set(st.seen);
  const fresh = all.filter(d => !seen.has(d.startTime) && readable(d))
    .sort((a, b) => a.startTime - b.startTime);
  for (const d of fresh){
    if (seen.has(d.startTime)) continue;
    seen.add(d.startTime); st.seen.push(d.startTime);
    const b = st.active;
    if (b && d.startTime > b.foundAt){
      const g = gradePass(b, d);
      if (g === 'clean') b.passes.push(d.startTime);
      if (g) st.log.push({ t: d.startTime, id: b.foundAt, kind: g, n: b.passes.length, name: b.name });
      if (b.passes.length >= BOSS_PASSES){
        st.log[st.log.length - 1].kind = 'beaten';
        st.beaten.push({ lat: b.lat, lon: b.lon, h: b.h, name: b.name, id: b.foundAt, at: now, bonus: BOSS_BONUS });
        st.active = null;
      }
    }
    st.spots.push(...hardBrakeSpots(d));
  }
  if (!st.active){
    const f = findBoss(st.spots, st.beaten, now);
    if (f){
      const src = all.find(d => d.startTime === f.t);
      st.active = { lat: f.lat, lon: f.lon, h: f.h, et: f.et, drives: f.drives, foundAt: now, name: null,
                    passes: [], track: snippet(src, f.et) };
      if (fresh.some(d => d.startTime === f.latest)) st.log.push({ t: f.latest, id: now, kind: 'new', n: 0, name: null });
    }
  }
  st.seen = st.seen.slice(-500); st.spots = st.spots.slice(-400); st.log = st.log.slice(-60);
  return st;
}

export function settleBosses(drives, now = Date.now()){
  const prev = loadBosses(), next = advanceBosses(prev, drives, now);
  if (JSON.stringify(prev) !== JSON.stringify(next)) saveBosses(next);
  return next;
}

/** Look up the boss's street once. Resolves to the name, or null when offline. */
export async function nameBoss({ lookup = streetAt } = {}){
  const b = loadBosses().active;
  if (!b || b.name) return b?.name || null;
  // Ask about the road just before the brake: at a corner the nearest street
  // could be the one crossing it.
  const track = b.track || [], i = track.findIndex(p => p.t >= b.et), k = i > 0 ? indexAway(track, i, 35, -1) : -1;
  const at = k >= 0 ? track[k] : b;
  const name = await lookup(at.lat, at.lon).catch(() => null);
  if (!name) return null;
  const st = loadBosses();                      // re-read: the lookup took a while
  if (st.active?.foundAt !== b.foundAt) return null;
  st.active.name = name;
  saveBosses(st);
  return name;
}

export const bossPoints = (st = loadBosses()) => st.beaten.reduce((s, b) => s + (b.bonus || 0), 0);

/** Why there's no boss: too little driving to tell, or genuinely no repeat spot. */
export const enoughHistory = st => st.seen.length >= BOSS_MIN_HISTORY;

/** What this drive did to a boss, for the recap's one game line. Null if nothing. */
export function bossRecapLine(st, drive){
  // One drive can beat a boss and turn up the next one. The win is the news.
  const mine = st.log.filter(x => x.t === drive?.startTime);
  const e = mine.find(x => x.kind === 'beaten') || mine[mine.length - 1];
  if (!e) return null;
  const name = (st.active?.foundAt === e.id && st.active.name)
    || st.beaten.find(b => b.id === e.id)?.name || e.name || 'Your repeat spot';
  const text = {
    beaten: `beaten · +${BOSS_BONUS} points`,
    clean:  `clean pass · ${e.n} of ${BOSS_PASSES}`,
    new:    'new boss. See it on Rewards',
    miss:   `still standing · ${e.n} of ${BOSS_PASSES}, nothing lost`,
  }[e.kind];
  return { game: 'boss', kind: e.kind, title: name, text };
}
