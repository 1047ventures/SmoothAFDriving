/**
 * Small geometry helpers over a drive's GPS track, shared by Bosses (did this
 * drive really go through that spot, that way?) and Ghost (is this the same
 * trip?). Pure: no storage, no DOM.
 */
import { distToSegment } from './streets.js';

const M_PER_DEG = 111111;
const RAD = Math.PI / 180;

export const metersBetween = (a, b) =>
  Math.hypot((b.lat - a.lat) * M_PER_DEG, (b.lon - a.lon) * M_PER_DEG * Math.cos((a.lat + b.lat) / 2 * RAD));

/** Compass bearing a → b, 0–360. */
export function bearing(a, b){
  const x = (b.lon - a.lon) * Math.cos((a.lat + b.lat) / 2 * RAD), y = b.lat - a.lat;
  return (Math.atan2(x, y) / RAD + 360) % 360;
}

/** Smallest angle between two bearings, 0–180. */
export function angleDiff(a, b){
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export const cleanTrack = samples => (samples || []).filter(s =>
  s && Number.isFinite(s.lat) && Number.isFinite(s.lon) && Number.isFinite(s.t));

/** First track index at least `metres` away from track[i], walking dir (-1 / +1). */
export function indexAway(track, i, metres, dir){
  for (let j = i + dir; j >= 0 && j < track.length; j += dir){
    if (metersBetween(track[i], track[j]) >= metres) return j;
  }
  return -1;
}

/** Direction of travel arriving at time t, or null if the car had barely moved. */
export function headingInto(track, t, metres = 30){
  if (!track.length || !Number.isFinite(t)) return null;
  let i = track.findIndex(s => s.t >= t);
  if (i < 0) i = track.length - 1;
  const j = indexAway(track, i, metres, -1);
  return j < 0 ? null : bearing(track[j], track[i]);
}

const MAX_GAP_MS = 6000;    // a longer hole in the track proves nothing about the road between

/**
 * Did this track go through `spot` ({lat, lon, h}) heading the same way?
 * Needs a fix-to-fix path within `within` metres of it, an approach from the
 * right direction, and the car carrying on past it. A parallel street, the
 * opposite side, a GPS hole or a drive that ended there is not a pass.
 */
export function passesThrough(track, spot, { within = 25, maxAngle = 45, before = 60, after = 40 } = {}){
  for (let i = 1; i < track.length; i++){
    const a = track[i - 1], b = track[i];
    if (b.t - a.t > MAX_GAP_MS || b.t <= a.t) continue;
    if (metersBetween(a, spot) > 400) continue;
    if (distToSegment(spot, a, b) > within) continue;
    const from = indexAway(track, i, before, -1), to = indexAway(track, i, after, 1);
    if (from < 0 || to < 0) continue;
    if (angleDiff(bearing(track[from], b), spot.h) > maxAngle) continue;
    let hole = false;
    for (let j = from + 1; j <= to; j++) if (track[j].t - track[j - 1].t > MAX_GAP_MS){ hole = true; break; }
    if (!hole) return true;
  }
  return false;
}

/** Plain compass word for a bearing. */
export function compass(h){
  return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(h / 45) % 8];
}
