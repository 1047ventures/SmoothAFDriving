import {
  STORAGE_KEY,
  DEVICE_KEY,
  DEVICE_SECRET_KEY,
  SYNCED_KEY,
  LIFETIME_SCORE_KEY,
  DRIVER_NAME_KEY,
  DRIVER_FIRST_KEY,
  DRIVER_LAST_KEY,
  MAX_STORED_DRIVES,
  ACTIVE_DRIVE_KEY,
  OSM_SPEED_CACHE,
  OSM_CACHE_TTL,
  OSM_CACHE_MAX,
  SOCIAL_HANDLES_KEY,
  CORRIDORS_KEY,
  DRILLS_KEY,
  BOSSES_KEY,
  RUNS_KEY,
} from '../constants.js';
import { slugifyCorridorId } from './corridors.js';

// ── Lifetime score ────────────────────────────────────────────────────────────
export function loadLifetimeScore(){
  try { const v = parseFloat(localStorage.getItem(LIFETIME_SCORE_KEY)); return isNaN(v) ? 100 : v; } catch { return 100; }
}
export function saveLifetimeScore(s){
  try { localStorage.setItem(LIFETIME_SCORE_KEY, String(Math.round(s))); } catch {}
}

// ── Driver name ───────────────────────────────────────────────────────────────
export function loadDriverName(){
  try { return localStorage.getItem(DRIVER_NAME_KEY) || ''; } catch { return ''; }
}
export function saveDriverName(n){
  try { localStorage.setItem(DRIVER_NAME_KEY, n.trim()); } catch {}
}
export function loadDriverFirst(){
  try { return localStorage.getItem(DRIVER_FIRST_KEY) || ''; } catch { return ''; }
}
export function loadDriverLast(){
  try { return localStorage.getItem(DRIVER_LAST_KEY) || ''; } catch { return ''; }
}
/**
 * Save a first/last name together. Keeps the split (for the operator view and
 * the account metadata) and the composed "First Last" in DRIVER_NAME_KEY, which
 * is the single name the rest of the app already reads.
 */
export function saveDriverIdentity(first, last){
  const f = (first || '').trim();
  const l = (last || '').trim();
  try {
    localStorage.setItem(DRIVER_FIRST_KEY, f);
    localStorage.setItem(DRIVER_LAST_KEY, l);
    localStorage.setItem(DRIVER_NAME_KEY, [f, l].filter(Boolean).join(' '));
  } catch {}
}

// ── Lifetime score ────────────────────────────────────────────────────────────
/**
 * The lifetime score: the average of EVERY scored drive. It's what Home shows, and
 * where each new drive's live score starts. Re-derived on launch so older installs,
 * which kept a 10-drive average, catch up.
 */
export function migrateLifetimeScore(){
  if (!loadDrives().some(d => d.score != null)){
    if (localStorage.getItem(LIFETIME_SCORE_KEY) === null) saveLifetimeScore(100);
    return;
  }
  recomputeLifetimeScore();
}

/** Recompute the lifetime score (average of all scored drives) after anything changes the history. */
export function recomputeLifetimeScore(){
  const drives = loadDrives().filter(d => d.score != null);
  if (!drives.length) return;
  saveLifetimeScore(Math.round(drives.reduce((s, d) => s + d.score, 0) / drives.length));
}

// ── Drives ────────────────────────────────────────────────────────────────────
export function loadDrives(){
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
/**
 * Persist the drive list, trimmed to MAX_STORED_DRIVES.
 *
 * GPS samples dominate the payload (a long drive is ~380 KB on its own, and a
 * full history runs past the ~5 MB localStorage budget), so on a quota error we
 * shed `samples` from the oldest drives and retry rather than silently dropping
 * the whole write. A drive without samples still lists and scores fine — only
 * the review map needs them, and those can be re-fetched from the cloud.
 * Returns true if the list was persisted.
 */
export function saveDrives(all){
  const trimmed = all.slice(0, MAX_STORED_DRIVES);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    return true;
  } catch {}

  // Over quota — drop samples oldest-first until it fits.
  const shed = trimmed.map(d => ({ ...d }));
  for (let i = shed.length - 1; i >= 0; i--){
    if (!shed[i].samples || !shed[i].samples.length) continue;
    shed[i] = { ...shed[i], samples: [], samplesDropped: true };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(shed));
      return true;
    } catch {}
  }
  return false;
}
/**
 * Save something small that must not be lost (game progress, earned points).
 * Drives are kept right up to the storage limit, so a small write can be the one
 * that fails: make room by dropping the oldest drive's GPS track and try again.
 */
function setWithRoom(key, value){
  const put = () => { try { localStorage.setItem(key, value); return true; } catch { return false; } };
  if (put()) return true;
  const all = loadDrives();
  for (let i = all.length - 1; i > 0; i--){          // never the newest drive
    if (!all[i].samples?.length) continue;
    all[i] = { ...all[i], samples: [], samplesDropped: true };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch { continue; }
    if (put()) return true;
  }
  return false;
}
export function saveDrive(drive){
  const all = loadDrives();
  all.unshift(drive);
  saveDrives(all);
}

/**
 * Replace a stored drive in place (matched by startTime) with an updated copy —
 * e.g. after its score is recomputed from newly-fetched stop causes. No-op if the
 * drive isn't in the list. Returns true if it replaced something.
 */
export function updateStoredDrive(drive){
  if (!drive || drive.startTime == null) return false;
  const all = loadDrives();
  const i = all.findIndex(d => d.startTime === drive.startTime);
  if (i < 0) return false;
  all[i] = drive;
  saveDrives(all);
  return true;
}

export function toggleFavoriteDrive(idx, callbacks = {}){
  const all = loadDrives();
  if (!all[idx]) return;
  all[idx].starred = !all[idx].starred;
  saveDrives(all);
  callbacks.onUpdate?.();
}

export function deleteDrive(idx, callbacks = {}){
  const all = loadDrives();
  all.splice(idx, 1);
  saveDrives(all);
  // Deleting a drive changes the drive set the lifetime score is averaged from,
  // so recompute it — otherwise the stored score goes stale and the home number
  // doesn't move when you remove a bad drive.
  recomputeLifetimeScore();
  callbacks.onUpdate?.();
}

// ── Device / sync ─────────────────────────────────────────────────────────────
export function getDeviceId(){
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id){
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

/**
 * This install's private delete key. Unlike the device id (an identifier that
 * shows up in admin screens and copied debug output), this never leaves the
 * phone except to prove ownership when deleting a drive; uploads carry only its
 * SHA-256. Signed-out users delete their cloud drives with it.
 */
export function getDeviceSecret(){
  let s = localStorage.getItem(DEVICE_SECRET_KEY);
  if (!s){
    const b = crypto.getRandomValues(new Uint8Array(32));
    s = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(DEVICE_SECRET_KEY, s);
  }
  return s;
}

/** Hex SHA-256 of the device secret, or null where Web Crypto is unavailable. */
export async function getDeviceSecretHash(){
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(getDeviceSecret()));
    return Array.from(new Uint8Array(buf), x => x.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

export function getSyncedIds(){
  try { return new Set(JSON.parse(localStorage.getItem(SYNCED_KEY) || '[]')); }
  catch { return new Set(); }
}

export function markSynced(driveId){
  const ids = getSyncedIds();
  ids.add(driveId);
  try { localStorage.setItem(SYNCED_KEY, JSON.stringify([...ids])); } catch {}
}

// ── Social handles ────────────────────────────────────────────────────────────
export function loadSocialHandles(){
  try { return JSON.parse(localStorage.getItem(SOCIAL_HANDLES_KEY) || '{}'); } catch { return {}; }
}
export function saveSocialHandles(handles){
  try { localStorage.setItem(SOCIAL_HANDLES_KEY, JSON.stringify(handles)); } catch {}
}

// ── OSM speed-limit cache ─────────────────────────────────────────────────────
function osmCacheKey(lat, lon){
  return `${lat.toFixed(3)}_${lon.toFixed(3)}`;
}

function loadOsmCache(){
  try { return JSON.parse(localStorage.getItem(OSM_SPEED_CACHE) || '{}'); }
  catch { return {}; }
}

function saveOsmCache(cache){
  try { localStorage.setItem(OSM_SPEED_CACHE, JSON.stringify(cache)); } catch {}
}

export function getOsmLimit(lat, lon){
  const cache = loadOsmCache();
  const entry = cache[osmCacheKey(lat, lon)];
  if (!entry) return null;
  if (Date.now() - entry.ts > OSM_CACHE_TTL) return null;
  return entry.limitMps;
}

export function setOsmLimit(lat, lon, limitMps){
  const cache = loadOsmCache();
  const key   = osmCacheKey(lat, lon);
  cache[key]  = { limitMps, ts: Date.now() };
  // LRU eviction: drop oldest entries when over cap
  const keys  = Object.keys(cache);
  if (keys.length > OSM_CACHE_MAX){
    keys.sort((a, b) => cache[a].ts - cache[b].ts)
        .slice(0, keys.length - OSM_CACHE_MAX)
        .forEach(k => delete cache[k]);
  }
  saveOsmCache(cache);
}

// ── Corridors ─────────────────────────────────────────────────────────────────

/** Latest drivenAt timestamp within a corridor entry's drive list (guards missing/legacy fields). */
function lastDrivenAt(entry){
  const drives = entry?.drives || [];
  return drives.reduce((max, d) => Math.max(max, d?.drivenAt || 0), -Infinity);
}

/**
 * One-time, idempotent merge of corridor entries that were previously keyed by
 * name+city into the current name-only identity. Groups all stored corridors by
 * `slugifyCorridorId(name)`; when more than one legacy entry maps to the same
 * canonical id, they're combined into a single corridor — drive histories are
 * concatenated (so drive counts, score history and distance totals are all
 * preserved, keeping both the best and the most recent drives), and the
 * display fields (city, center, osmWayId) are taken from whichever legacy
 * entry has the most recent drive.
 *
 * Safe to call on every load: once every entry's corridorId already matches
 * its canonical name-only id (the common case after the first run), this is a
 * no-op and returns the input untouched.
 */
export function mergeDuplicateCorridors(corridors){
  if (!Array.isArray(corridors) || !corridors.length) return corridors;

  const groups = new Map(); // canonicalId -> legacy entries[]
  for (const entry of corridors){
    if (!entry || !entry.name) continue;
    const canonicalId = slugifyCorridorId(entry.name);
    if (!groups.has(canonicalId)) groups.set(canonicalId, []);
    groups.get(canonicalId).push(entry);
  }

  // No-op fast path: every entry is already its own group under the correct id.
  const alreadyMerged = groups.size === corridors.length
    && corridors.every(entry => entry?.corridorId === slugifyCorridorId(entry?.name || ''));
  if (alreadyMerged) return corridors;

  const merged = [];
  for (const [canonicalId, entries] of groups){
    if (entries.length === 1){
      const [only] = entries;
      merged.push(only.corridorId === canonicalId ? only : { ...only, corridorId: canonicalId });
      continue;
    }
    // Multiple legacy (name+city) entries for the same road — combine them.
    let mostRecent = entries[0], mostRecentTs = lastDrivenAt(entries[0]);
    for (let i = 1; i < entries.length; i++){
      const ts = lastDrivenAt(entries[i]);
      if (ts > mostRecentTs){ mostRecent = entries[i]; mostRecentTs = ts; }
    }
    const combinedDrives = entries
      .flatMap(e => e.drives || [])
      .sort((a, b) => (a?.drivenAt || 0) - (b?.drivenAt || 0));
    merged.push({
      corridorId: canonicalId,
      name:       mostRecent.name,
      city:       mostRecent.city,
      centerLat:  mostRecent.centerLat,
      centerLon:  mostRecent.centerLon,
      osmWayId:   mostRecent.osmWayId ?? null,
      drives:     combinedDrives,
    });
  }
  return merged;
}

export function loadCorridors(){
  let corridors;
  try { corridors = JSON.parse(localStorage.getItem(CORRIDORS_KEY) || '[]'); } catch { return []; }
  const merged = mergeDuplicateCorridors(corridors);
  if (merged !== corridors) saveCorridors(merged);
  return merged;
}
export function saveCorridors(corridors){
  try { localStorage.setItem(CORRIDORS_KEY, JSON.stringify(corridors)); } catch {}
}
export function upsertCorridorDrive({ name, city, centerLat, centerLon, osmWayId, score, distanceMeters, drivenAt }){
  const all = loadCorridors();
  const id  = slugifyCorridorId(name);
  const idx = all.findIndex(c => c.corridorId === id);
  const drive = { score, distanceMeters, drivenAt };
  if (idx === -1){
    all.push({ corridorId: id, name, city, centerLat, centerLon, osmWayId: osmWayId || null, drives: [drive] });
  } else {
    // Refresh display fields to the latest drive's city/road-name metadata,
    // and keep combining the drive history (count, scores, distance, timestamps).
    all[idx].city      = city;
    all[idx].centerLat  = centerLat;
    all[idx].centerLon  = centerLon;
    all[idx].osmWayId   = osmWayId || all[idx].osmWayId || null;
    all[idx].drives.push(drive);
  }
  saveCorridors(all);
}

// ── Drills ────────────────────────────────────────────────────────────────────
export function loadDrills(){
  try {
    const v = JSON.parse(localStorage.getItem(DRILLS_KEY) || 'null');
    return v && typeof v === 'object' ? { active: v.active || null, earned: v.earned || {}, last: v.last || null }
                                     : { active: null, earned: {}, last: null };
  } catch { return { active: null, earned: {}, last: null }; }
}
export function saveDrills(d){
  return setWithRoom(DRILLS_KEY, JSON.stringify(d));
}

// ── Bosses ────────────────────────────────────────────────────────────────────
export function loadBosses(){
  let v = null;
  try { v = JSON.parse(localStorage.getItem(BOSSES_KEY) || 'null'); } catch {}
  const list = x => Array.isArray(x) ? x : [];
  const a = v?.active;
  return {
    seen: list(v?.seen), spots: list(v?.spots), beaten: list(v?.beaten), log: list(v?.log),
    active: a && Number.isFinite(a.lat) && Number.isFinite(a.lon) && Number.isFinite(a.h) && Array.isArray(a.passes) ? a : null,
  };
}
export function saveBosses(b){
  return setWithRoom(BOSSES_KEY, JSON.stringify(b));
}

// ── Ghost runs ────────────────────────────────────────────────────────────────
// Paths are packed as whole 1e-5° steps from the point before: about a third of
// the size, on a phone where this shares ~5 MB with the drives themselves.
const packPath = p => p.flatMap((x, i) => [x.lat, x.lon].map((v, k) =>
  Math.round(v * 1e5) - (i ? Math.round((k ? p[i - 1].lon : p[i - 1].lat) * 1e5) : 0)));
function unpackPath(a){
  const out = []; let la = 0, lo = 0;
  for (let i = 0; i + 1 < a.length; i += 2){ la += a[i]; lo += a[i + 1]; out.push({ lat: la / 1e5, lon: lo / 1e5 }); }
  return out;
}
export function loadRuns(){
  try {
    const v = JSON.parse(localStorage.getItem(RUNS_KEY) || '[]');
    return (Array.isArray(v) ? v : [])
      .filter(r => r && Number.isFinite(r.t) && Number.isFinite(r.sm) && Array.isArray(r.p) && r.p.length >= 4 && Array.isArray(r.st) && Array.isArray(r.cuts))
      .map(({ p, ...r }) => ({ ...r, path: unpackPath(p) }));
  } catch { return []; }
}
export function saveRuns(runs){
  return setWithRoom(RUNS_KEY, JSON.stringify(runs.map(({ path, ...r }) => ({ ...r, p: packPath(path) }))));
}
