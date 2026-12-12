// Crews: up to 8 people, invite only, one weekly goal in smooth miles.
// The database works everything out and decides who may see what
// (supabase/migrations/*_crews.sql). This only asks.
import { SB_URL } from '../constants.js';
import { authHeaders, isSignedIn, refreshIfNeeded } from './auth.js';
import { CLOUD_WRITES } from './supabase.js';

export const CREW_MAX = 8;

/** Always resolves to { ok, ... }; never throws. */
async function rpc(fn, args = {}){
  if (!CLOUD_WRITES) return { ok: false, error: 'offline' };
  try {
    await refreshIfNeeded();
    if (!isSignedIn()) return { ok: false, error: 'signed_out' };
    const res = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
      method:  'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body:    JSON.stringify(args),
    });
    const out = res.ok ? await res.json() : null;
    return out && typeof out.ok === 'boolean' ? out : { ok: false, error: 'offline' };
  } catch {
    return { ok: false, error: 'offline' };
  }
}

export const createCrew   = (name, display) => rpc('crew_create', { p_name: name, p_display: display });
export const joinCrew     = (code, display) => rpc('crew_join', { p_code: code, p_display: display });
export const leaveCrew    = () => rpc('crew_leave');
export const removeMember = id => rpc('crew_remove', { p_member: id });
export async function renameMe(display){
  const out = await rpc('crew_view', { p_display: display });
  return out.name_error ? { ok: false, error: out.name_error } : out;
}

/** The crew, or null when there isn't one. New tracks are walked a few per call. */
export async function loadCrew(){
  let out = await rpc('crew_view');
  for (let i = 0; i < 4 && out.ok && out.crew?.catching_up; i++) out = await rpc('crew_view');
  return out;
}

/** The one who improved most this week, or null when nobody has (yet). */
export function mostImproved(members){
  const up = (members || []).filter(m => m.better > 0).sort((a, b) => b.better - a.better);
  return up[0] || null;
}

export const prettyCode = c => String(c || '').replace(/^(.{5})(.{5})$/, '$1-$2');

const ERRORS = {
  offline:       'Couldn’t reach the server. Check your connection and try again.',
  signed_out:    'You’ve been signed out. Sign in and try again.',
  bad_crew_name: 'Pick a crew name, 2 to 24 characters.',
  bad_name:      'Pick a name your crew will know, up to 24 characters. Not an email.',
  name_taken:    'Someone in that crew already goes by that. Pick another name.',
  slow_down:     'That’s a lot of tries. Give it an hour.',
  already_in:    'You’re already in a crew. Leave that one first.',
  no_such_code:  'No crew has that code. Codes change whenever someone leaves, so ask for a fresh one.',
  full:          'That crew’s full. Eight is the max.',
  not_allowed:   'Only whoever runs the crew can do that.',
};
export const crewError = e => ERRORS[e] || 'That didn’t work. Try again.';
