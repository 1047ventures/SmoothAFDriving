// One short coaching cue for the CarPlay / Apple Watch drive card, read from the
// last few minutes so it lets go of an old mistake. '' when there is too little
// driving to judge, or nothing worth saying: a blank beats a guess.
//
// Full stops never produce a cue here. The recap can talk about timing lights,
// but nothing on the dash should ever nudge someone to roll through a stop.
import { analyzeDrive, movingSecondsSoFar } from './scoring.js';
import { SMOOTH_LA_LO, SMOOTH_LA_HI } from '../constants.js';
import { clamp, linMap } from '../utils/math.js';

export const CUE_WINDOW_MS   = 3 * 60 * 1000;
export const CUE_REFRESH_MS  = 15 * 1000;  // a cue that flickers is a distraction
const CUE_MIN_MOVING_SEC = 45;
const NEEDS_WORK = 70;                     // same line the recap's coaching uses
const PRAISE     = 90;

export const CUES = { brake: 'Brake earlier', pedals: 'Softer pedals', smooth: 'Nice and smooth' };

/** @param drive a drive from buildDriveFromState() (samples carry `la`, start-relative `t`) */
export function liveCue(drive){
  const all = drive?.samples || [];
  if (!all.length) return '';
  const from = all[all.length - 1].t - CUE_WINDOW_MS;
  const samples = all.filter(s => s.t >= from);
  if (movingSecondsSoFar(samples) < CUE_MIN_MOVING_SEC) return '';

  const a = analyzeDrive({
    ...drive, samples,
    events: (drive.events || []).filter(e => e.t >= from),
    durationMs: samples[samples.length - 1].t - samples[0].t,
  });
  // Pedals only. dims.smoothness also drops on a rough road, which isn't the driver.
  const push   = clamp(linMap(a.p90Harshness, SMOOTH_LA_LO, SMOOTH_LA_HI, 100, 0), 0, 100);
  const pedals = 0.6 * push + 0.4 * a.transitionScore;
  const braking = a.dims.braking;   // a neutral 85 until there has been a stop to judge

  if (braking < NEEDS_WORK && braking <= pedals) return CUES.brake;
  if (pedals < NEEDS_WORK)  return CUES.pedals;
  if (braking < NEEDS_WORK) return CUES.brake;
  return pedals >= PRAISE && braking >= 85 ? CUES.smooth : '';
}
