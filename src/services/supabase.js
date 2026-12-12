import { loadDrives, getDeviceId, getDeviceSecret, getDeviceSecretHash, getSyncedIds, markSynced } from './storage.js';
import {
  DRIVER_NAME_KEY, USER_EMAIL_KEY, ONBOARDED_KEY, PROFILE_SYNCED_KEY,
  SB_URL, SB_ANON,
} from '../constants.js';
import { authHeaders, currentUser } from './auth.js';
import { Capacitor } from '@capacitor/core';

// In the iOS app a relative /api path stays inside the WebView, which answers
// every path with index.html and a 200. The endpoints live on the site.
export const apiUrl = path =>
  (Capacitor.isNativePlatform() ? 'https://smoothafdriving.pages.dev' : '') + path;

/**
 * The local dev server (`npm run dev`, Vite mode "development") talks to the
 * SAME Supabase project as production. Test drives seeded or simulated there
 * used to upload as a phantom anonymous driver and inflate the real numbers
 * (Oct 2026: two devices, ~95 fake drives). So in dev, nothing is written to
 * the cloud. Reads still work. Vitest runs in mode "test" and the shipped app
 * in "production", so neither is affected. `npm run preview` serves a production
 * build, so it is recognised by its localhost address instead (see below).
 */
// A production build opened from this computer (`npm run preview`) is a test too.
// The iOS app also runs on "localhost", so only a plain web page counts as local.
const localPreview = import.meta.env?.MODE === 'production'
  && !Capacitor.isNativePlatform()
  && ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);
export const CLOUD_WRITES = import.meta.env?.MODE !== 'development' && !localPreview;

/**
 * Remove a drive's cloud row so the server-derived leaderboard and the operator
 * dashboard stop counting a drive the user deleted on the phone. Goes through
 * delete_my_drive, which only deletes what the caller owns: signed in, by
 * auth.uid(); signed out, by this device's id plus its private secret (the row
 * stores the secret's hash). Fails soft: offline, or before the migration is
 * applied, it just returns false and the local delete still stands.
 * Returns true only if the server confirmed a row was removed.
 */
export async function deleteCloudDrive(startTime){
  if (!CLOUD_WRITES) return false;
  if (startTime == null) return false;
  try {
    const res = await fetch(`${SB_URL}/rest/v1/rpc/delete_my_drive`, {
      method:  'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        p_start_time:    startTime,
        p_device_id:     getDeviceId(),
        p_device_secret: getDeviceSecret(),
      }),
    });
    if (!res.ok) return false;
    const n = await res.json().catch(() => 0);
    return Number(n) > 0;
  } catch {
    return false;
  }
}

export async function pushDriveToSupabase(drive){
  if (!CLOUD_WRITES) return;
  if (!drive || !drive.startTime) return;
  if (drive.simulated) return;   // demo/replay drives are never real driving
  const driveId = String(drive.startTime); // stable local ID
  if (getSyncedIds().has(driveId)) return;  // already uploaded
  try {
    const uid = currentUser()?.id;
    const secretHash = await getDeviceSecretHash();
    const payload = {
      device_id:       getDeviceId(),
      // Proof this install recorded the drive, so it can delete it while signed
      // out (delete_my_drive). Only the hash is uploaded; the secret stays here.
      ...(secretHash ? { device_secret_hash: secretHash } : {}),
      // Stamped at insert time — this is what makes a drive follow the driver to
      // a new phone instead of being stranded on this one.
      //
      // OMITTED entirely when signed out rather than sent as null, so an app
      // build that reaches a database where the accounts migration hasn't run
      // yet still uploads exactly as it did before. Sending the key would 400 on
      // the missing column, and pushDriveToSupabase swallows errors — drives
      // would silently stop syncing.
      ...(uid ? { user_id: uid } : {}),
      start_time:      drive.startTime,
      duration_ms:     drive.durationMs,
      distance_meters: drive.distanceMeters,
      top_speed_mps:   drive.topSpeedMps,
      score:           drive.score,
      // Scoring breakdown + OBD summary for the operator dashboard. Columns added
      // in 20260930120000_drive_detail_columns.sql; a DB that predates them 400s
      // on the unknown column, handled by the same retry that drops user_id below.
      dims:            drive.dims ?? null,
      efficiency:      drive.efficiency ?? null,
      obd:             drive.obd ?? null,
      event_count:     drive.eventCount,
      simulated:       !!drive.simulated,
      // Sensor status and stop causes ride along in the settings JSON: they say what
      // the score was based on, and need no column of their own.
      settings: drive.settingsSnapshot ? {
        ...drive.settingsSnapshot,
        ...(drive.sensor ? { sensor: drive.sensor } : {}),
        ...(drive.stopCauses ? { stopCauses: drive.stopCauses } : {}),
      } : null,
      samples:         drive.samples,
      events:          drive.events,
      dest_label:       drive.destination?.label ?? null,
      dest_lat:         drive.destination?.lat ?? null,
      dest_lng:         drive.destination?.lng ?? null,
      route_distance_m: drive.routeDistanceM ?? null,
      target_eta_sec:   drive.targetEtaSec ?? null,
      effectiveness:    drive.effectiveness ?? null,
    };
    let body = payload;
    let res = await postDrive(body);

    // A migration may not have reached this database yet, in which case
    // PostgREST rejects the unknown column (PGRST204 / 400) — one column per
    // response. The drive is still valid without the optional columns, and this
    // function swallows failures, so without these retries a driver would
    // silently stop syncing. Strip whichever optional group the error names and
    // resend, until none is named. Groups that can lag:
    //   • device_secret_hash (20261017120000),
    //   • dims/efficiency/obd (the drive-detail columns), and
    //   • user_id (the accounts migration) — sent as an anonymous row instead;
    //     signing in later claims it via claimDeviceDrives().
    const optional = [
      [/device_secret_hash/,   ['device_secret_hash']],
      [/dims|efficiency|obd/,  ['dims', 'efficiency', 'obd']],
      [/user_id/,              ['user_id']],
    ];
    for (let tries = 0; !res.ok && tries < optional.length; tries++){
      let group = null;
      for (const g of optional){
        if (g[1].some(k => k in body) && await mentionsColumn(res, g[0])) { group = g; break; }
      }
      if (!group) break;
      body = Object.fromEntries(Object.entries(body).filter(([k]) => !group[1].includes(k)));
      res = await postDrive(body);
    }

    if (res.ok) markSynced(driveId);
  } catch { /* offline – will retry on next startup */ }
}

function postDrive(payload){
  return fetch(`${SB_URL}/rest/v1/drives`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'Content-Type':  'application/json',
      'Prefer':        'return=minimal',
    },
    body: JSON.stringify(payload),
  });
}

/** True when a failed response's body mentions the given column pattern. */
async function mentionsColumn(res, re){
  try {
    const body = await res.clone().text();
    return re.test(body);
  } catch { return false; }
}

// Sync any drives that weren't uploaded yet (e.g. was offline during drive)
export function syncPendingDrives(){
  const drives = loadDrives();
  drives.forEach(d => pushDriveToSupabase(d));
}

/**
 * Publishing a score is no longer a thing the client does.
 *
 * This used to POST {device_id, username, lifetime_score} to a `drivers` table
 * that was never created — every write 404'd into a bare catch, so a feature
 * that looked implemented did nothing for months. Worse, had the table existed,
 * anyone with the anon key could have written any score under any name.
 *
 * Standing does not get asserted now; it gets derived from the drives actually
 * recorded. Kept as a no-op rather than deleted because callers exist in the
 * drive-finalise path, and a silent no-op there is preferable to a crash at the
 * end of someone's drive.
 */
export async function syncToLeaderboard(){
  return null;
}

/**
 * The leaderboard, read from the server-derived view.
 *
 * Ranking comes from a minimum of three non-simulated drives per driver, so a
 * single lucky trip — or one produced by the simulator at a desk — cannot top
 * it. The view exposes a handle and numbers, never coordinates or ids.
 */
export async function fetchLeaderboard(){
  try {
    const res = await fetch(
      `${SB_URL}/rest/v1/leaderboard?select=username,lifetime_score,drives,miles`
      + `&order=lifetime_score.desc&limit=25`,
      { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch { return null; }
}

export async function registerUser({ name, email, device_id }) {
  if (!CLOUD_WRITES) return;
  try {
    const res = await fetch(apiUrl('/api/register-user'), {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, device_id }),
    });
    if (res.ok) localStorage.setItem(PROFILE_SYNCED_KEY, '1');
  } catch { /* offline — caller retries via syncUserProfile on next startup */ }
}

export async function syncUserProfile() {
  if (!localStorage.getItem(ONBOARDED_KEY)) return;
  if (localStorage.getItem(PROFILE_SYNCED_KEY)) return;
  const name  = localStorage.getItem(DRIVER_NAME_KEY) || '';
  const email = localStorage.getItem(USER_EMAIL_KEY)  || '';
  await registerUser({ name, email, device_id: getDeviceId() });
}

/**
 * Fetch a device's drives from the cloud, METADATA ONLY (no GPS samples).
 *
 * Samples dominate the payload — a full history runs past the ~5 MB
 * localStorage budget, while the same drives without samples are ~74 KB. The
 * list, scores, and lifetime stats need none of it; only the review map does,
 * and that can be fetched per-drive on demand.
 *
 * Returns cloud rows (newest first), or null on any failure — never throws.
 */
const DRIVE_COLS = 'start_time,duration_ms,distance_meters,top_speed_mps,score,event_count,'
                 + 'simulated,dest_label,dest_lat,dest_lng,route_distance_m,target_eta_sec,effectiveness';

/**
 * Anonymous restore, via a function rather than a table read.
 *
 * `drives_select` is owner-only now — full GPS tracks were readable by anyone
 * holding the anon key, which ships in the client. Restore never needed that
 * breadth: it needs the drives of one device id, which get_device_drives
 * returns and nothing more.
 */
export async function fetchCloudDrives(deviceId){
  if (!deviceId) return null;
  try {
    const res = await fetch(`${SB_URL}/rest/v1/rpc/get_device_drives`, {
      method:  'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      // The secret only matches drives this install recorded; drives from a
      // pasted foreign id come back only if they predate the secret (legacy).
      body:    JSON.stringify({ p_device_id: deviceId, p_device_secret: getDeviceSecret() }),
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

/**
 * Every drive belonging to the signed-in account, across all their devices.
 * This is what restore becomes once identity exists — no UUID to paste.
 */
export async function fetchDrivesForUser(){
  const uid = currentUser()?.id;
  if (!uid) return null;
  return selectDrives(`user_id=eq.${encodeURIComponent(uid)}`);
}

async function selectDrives(filter){
  try {
    const url = `${SB_URL}/rest/v1/drives?select=${DRIVE_COLS}&${filter}&order=start_time.desc`;
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

/**
 * Adopt this device's previously anonymous drives into the account that just
 * signed in.
 *
 * Everything recorded before accounts existed is stamped with a device_id and a
 * null user_id. Without this, signing in would look like starting over — the
 * history would still be in the cloud but invisible to the new identity.
 *
 * Idempotent: the function only matches rows that are still unowned, so a
 * second run claims nothing. Returns the number of rows claimed, or null if the
 * call failed.
 *
 * This goes through the claim_drives RPC rather than a direct PATCH. The policy
 * that used to permit the PATCH read `using (user_id is null)` — "any signed-in
 * user may adopt any unowned row" — which was harmless while the leaderboard was
 * decoration and is free history the moment a score is worth a fuel discount.
 * The function claims only rows already stamped with the device_id we pass.
 */
export async function claimDeviceDrives(){
  if (!CLOUD_WRITES) return null;
  const uid = currentUser()?.id;
  if (!uid) return null;
  try {
    const res = await fetch(`${SB_URL}/rest/v1/rpc/claim_drives`, {
      method:  'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body:    JSON.stringify({ p_device_id: getDeviceId(), p_device_secret: getDeviceSecret() }),
    });
    if (!res.ok) return null;
    // The function returns a bare integer.
    const claimed = await res.json();
    return Number.isFinite(Number(claimed)) ? Number(claimed) : 0;
  } catch {
    return null;
  }
}

/** Map a cloud row onto the local drive shape the UI expects. */
export function cloudRowToDrive(r){
  return {
    startTime:      r.start_time,
    durationMs:     r.duration_ms,
    distanceMeters: r.distance_meters,
    topSpeedMps:    r.top_speed_mps,
    score:          r.score,
    eventCount:     r.event_count || 0,
    simulated:      !!r.simulated,
    effectiveness:  r.effectiveness ?? null,
    targetEtaSec:   r.target_eta_sec ?? null,
    routeDistanceM: r.route_distance_m ?? null,
    destination:    r.dest_label ? { label: r.dest_label, lat: r.dest_lat, lng: r.dest_lng } : null,
    // Restored drives carry no GPS track or events — the list and stats don't
    // need them, and the review map re-fetches on demand.
    samples: [],
    events:  [],
    restored: true,
  };
}
