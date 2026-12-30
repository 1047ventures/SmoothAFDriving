import { $, $$ } from '../utils/dom.js';
import { setRecording as setCarWakeRecording } from '../services/carWake.js';
import { showToast } from '../utils/toast.js';
import { state, calib, resetState } from '../state.js';
import { closeEndConfirm } from './confirmEnd.js';
import { CFG, LIVE_ETA_REFRESH_MS, LIVE_SCORE_BLEND_SEC, PIT_SPEED_MPS, PIT_STOP_MS } from '../constants.js';
import { mpsToMph, fmtDuration, fmtClock, clamp, haversine } from '../utils/math.js';
import { showScreen } from './router.js';
import { renderDriveList } from './home.js';
import { renderReview } from './review.js';
import { renderRecAvatar } from './garage.js';
import { finalizeAndReview, buildDriveFromState } from '../services/drive.js';
import { clearActiveDrive, persistActiveDrive } from '../services/drive.js';
import { analyzeDrive, computePitStopMs, movingSecondsSoFar } from '../services/scoring.js';
import { fetchRoute, isTrafficAware, etaBuffer } from '../services/routing.js';
import { onGpsUpdate, processSample, detectEvent } from '../services/sensors/gps.js';
import { calibrateAxes, createMotionHandler } from '../services/sensors/motion.js';
import { beginRawCapture, finishRawCapture, discardRawCapture, uploadPendingRaw } from '../services/sensors/rawCapture.js';
import { nativeMotionAvailable, startNativeMotion, stopNativeMotion } from '../services/sensors/nativeMotion.js';
import { startLocationWatch, stopLocationWatch, getCurrentPositionOnce } from '../services/sensors/location.js';
import { createAutoEndMonitor, trimDriveTail, AUTO_END } from '../services/autoEnd.js';
import { loadLog, recordOutcome, tunedConfig } from '../services/autoEndLearn.js';
import { carHasStartStop } from '../services/startStop.js';
import { showAutoEndPrompt, closeAutoEndPrompt } from './autoEndPrompt.js';
import { hudStart, hudStop, hudTick } from './hud.js';

const PACE_STRIP_ON = false;
import { musicStart, musicStop } from './music.js';
import { liveCue, CUE_REFRESH_MS } from '../services/liveCue.js';
import { startDriveActivity, updateDriveActivity, endDriveActivity } from '../services/liveActivity.js';
import { isConnected as isObdConnected, getLatest as getObdLatest } from '../services/obd.js';
import { showCarPromptIfNeeded } from './modals.js';
import { runPostDrivePrompts } from './postdrive.js';
import { pushDebugSample, renderDebugChart, updateDebugLegend, clearDebugBuffers } from './debug.js';
import { getPendingDestination } from './destination.js';

// Whether the motion sensor is actively contributing to this drive's scoring.
// Defaults true (most Android/desktop browsers fire devicemotion with no
// permission prompt at all); set explicitly by wireStartButton() on iOS based
// on the permission outcome. Read by markGpsAcquired() to pick the correct
// #rec-source label once GPS is live (Fix 1 + Fix 5).
let motionActive = true;

// iOS gates devicemotion behind DeviceMotionEvent.requestPermission(). Once the
// user has granted it, the `devicemotion` listener startRecording() attaches
// fires on its own — re-calling requestPermission() every drive was what popped
// a permission alert at the start of EVERY drive. We now arm it at most once per
// app launch (and only when we don't already have a stored grant), so a returning
// driver never sees the prompt again.
let motionArmedThisSession = false;

export function requestMotionPermissionIfNeeded(){
  if (typeof DeviceMotionEvent !== 'undefined' &&
      typeof DeviceMotionEvent.requestPermission === 'function'){
    return DeviceMotionEvent.requestPermission()
      .then(res => {
        if (res === 'granted'){
          try { localStorage.setItem('smoothaf.motion_perm', 'granted'); } catch {}
          try { document.cookie = 'saf_mp=1;max-age=31536000;path=/;SameSite=Strict'; } catch {}
        }
        return res === 'granted';
      })
      .catch(() => false);
  }
  return Promise.resolve(true);
}

export function motionPermGranted(){
  try { if (localStorage.getItem('smoothaf.motion_perm') === 'granted') return true; } catch {}
  try { if (document.cookie.includes('saf_mp=1')) return true; } catch {}
  return false;
}

export function flashEvent(type, latAccel, tier){
  const isExtreme = (tier || 2) >= 4;

  // Radar ring blast — bright glow pulse in event color
  const radar = document.getElementById('g-radar');
  if (radar){
    const blastClass = isExtreme ? `radar-blast-${type}-x` : `radar-blast-${type}`;
    radar.classList.remove('radar-blast-brake','radar-blast-accel','radar-blast-turn',
                           'radar-blast-brake-x','radar-blast-accel-x','radar-blast-turn-x');
    void radar.offsetWidth;
    radar.classList.add(blastClass);
    setTimeout(() => radar.classList.remove(blastClass), 950);
  }

  // Flash arc color on event (lock briefly so G update doesn't override)
  const arcProg = document.getElementById('arc-progress');
  const arcSvgEl = document.getElementById('arc-svg');
  if (arcProg && arcSvgEl){
    arcProg._eventLock = true;
    const eColor = type === 'brake' ? 'rgba(224,59,47,.95)' : type === 'accel' ? 'rgba(232,184,58,.95)' : 'rgba(90,180,240,.95)';
    const eGlow  = type === 'brake' ? 'rgba(224,59,47,.65)' : type === 'accel' ? 'rgba(232,184,58,.65)' : 'rgba(90,180,240,.55)';
    arcProg.setAttribute('stroke', eColor);
    arcSvgEl.style.filter = `drop-shadow(0 0 16px ${eGlow})`;
    setTimeout(() => { arcProg._eventLock = false; }, 1200);
  }

  // Directional burst
  const burstId = type === 'brake' ? 'burst-brake'
                : type === 'accel' ? 'burst-accel'
                : (latAccel >= 0 ? 'burst-right' : 'burst-left');
  const burst = document.getElementById(burstId);
  if (burst){
    burst.classList.remove('fire');
    void burst.offsetWidth;
    burst.classList.add('fire');
    setTimeout(() => burst.classList.remove('fire'), 800);
  }
}

export function setCalibUI(phase){
  // Only show failure — success is silent
  if (phase !== 'failed') return;
  const el = document.getElementById('calib-status');
  if (!el) return;
  el.style.display = 'block';
  el.textContent = 'Calibration failed · GPS fallback';
  el.style.color = '#f87171';
  setTimeout(() => { el.style.display = 'none'; }, 6000);
}

function updateRoadUI(){ /* roughness tracked in state.currentRoughness; shown in review */ }

// Directional G-force edge glow. `mag` is the force magnitude in m/s² pushing
// toward this edge; colour ramps green (smooth) → amber → red (harsh), opacity
// grows with magnitude. Below the deadzone the edge fades out.
const EG_DEADZONE = 0.6;   // m/s² — ignore idle jitter
function setEdgeGlow(id, mag){
  const el = document.getElementById(id);
  if (!el) return;
  if (mag < EG_DEADZONE){ el.style.opacity = '0'; return; }
  const col = mag < 2.0 ? '111,182,105'    // green — smooth
            : mag < 4.0 ? '232,160,58'      // amber — moderate
            :             '224,59,47';       // red — harsh
  const alpha = clamp((mag - EG_DEADZONE) / 3, 0.4, 0.9);
  el.style.setProperty('--eg-col', `rgba(${col},${alpha.toFixed(3)})`);
  el.style.opacity = '1';
}

// Fix 1 + Fix 5: called once the first real GPS sample lands. Swaps the
// "Acquiring GPS…" state back to the normal source label (which depends on
// whether motion permission was granted this drive) and hides the indicator.
function markGpsAcquired(){
  const srcEl = document.getElementById('rec-source');
  if (srcEl) srcEl.textContent = motionActive ? 'GPS + Motion' : 'GPS only';
  document.getElementById('gps-acquiring')?.classList.add('hidden');
}

function wireDebugPanel() {
  const handle = document.getElementById('debug-handle');
  const panel  = document.getElementById('debug-panel');
  if (!handle || !panel || handle._debugWired) return;
  handle._debugWired = true;
  handle.addEventListener('click', () => {
    const open = panel.classList.toggle('open');
    // Ride the handle up to sit on the panel's top lip when open, so it acts as
    // the panel's grab bar instead of floating in the middle of the data stream.
    handle.classList.toggle('open', open);
  });
}

// Destination Drive: the live pace strip. Uses a traffic-aware ETA re-fetched
// from the current position when available (Mapbox), otherwise a straight-line
// estimate. Pit stops (long parked stretches) pause the clock so a gas run can't
// make you "late". Ahead/behind is carried by the ▲/▼ glyph + colour.
function updatePaceStrip(last, now){
  const paceStrip = document.getElementById('pace-strip');
  const screen = document.getElementById('screen-record');
  screen?.classList.toggle('has-target', !!state.targetEtaSec);
  // Off with the clock bonus: a live ahead/behind readout pressures people to hurry.
  if (!PACE_STRIP_ON || !state.targetEtaSec){ paceStrip?.classList.add('hidden'); return; }
  paceStrip?.classList.remove('hidden');

  // ── Pit-stop accounting ─────────────────────────────────────────────────
  state.pitStopMs = computePitStopMs(state.samples);
  let inPit = false;
  if (last && (last.speed || 0) < PIT_SPEED_MPS && state.samples.length){
    let i = state.samples.length - 1, startT = last.t;
    while (i >= 0 && (state.samples[i].speed || 0) < PIT_SPEED_MPS){ startT = state.samples[i].t; i--; }
    inPit = (last.t - startT) >= PIT_STOP_MS;
  }
  state.inPitStop = inPit;

  refreshLiveEta(last, now);

  const bufferedEta = state.targetEtaSec * etaBuffer(); // seconds, provider-aware
  // Target arrival slides later by any pit time, so a stop is "free".
  const adjustedTargetMs = state.startTime + bufferedEta * 1000 + state.pitStopMs;
  const targetEl = paceStrip?.querySelector('.pace-target'); // whole label line
  const deltaEl  = document.getElementById('pace-delta');

  if (inPit){
    if (targetEl) targetEl.textContent = 'Clock paused';
    if (deltaEl){
      deltaEl.textContent = '⏸ PIT';
      deltaEl.classList.remove('ahead', 'behind');
    }
    return;
  }

  if (targetEl){
    targetEl.textContent = 'Target ' + new Date(adjustedTargetMs)
      .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  let deltaText = '—', deltaCls = '';
  if (state.liveEtaSec > 0 && last){
    // Traffic-aware: projected arrival = now + live ETA, vs the (pit-adjusted) target.
    const projectedMs = now + state.liveEtaSec * 1000;
    const delta = projectedMs - adjustedTargetMs; // + behind, - ahead
    const mag = fmtDuration(Math.abs(delta));
    deltaText = delta <= 0 ? `▲ ${mag}` : `▼ ${mag}`;
    deltaCls  = delta <= 0 ? 'ahead' : 'behind';
  } else if (last && state.routeDistanceM > 0){
    // Fallback: straight-line progress vs expected, with pit time removed.
    const remain = haversine({ lat: last.lat, lon: last.lon }, { lat: state.destination.lat, lon: state.destination.lng });
    const fracDone = clamp(1 - remain / state.routeDistanceM, 0, 1);
    const elapsedSec = (last.t - state.startTime - state.pitStopMs) / 1000;
    const delta = elapsedSec - fracDone * bufferedEta; // + behind, - ahead
    const mag = fmtDuration(Math.abs(delta) * 1000);
    deltaText = delta <= 0 ? `▲ ${mag}` : `▼ ${mag}`;
    deltaCls  = delta <= 0 ? 'ahead' : 'behind';
  }
  if (deltaEl){
    deltaEl.textContent = deltaText;
    deltaEl.classList.remove('ahead', 'behind');
    if (deltaCls) deltaEl.classList.add(deltaCls);
  }
}

// Re-fetch the traffic-aware ETA from the current position at most every
// LIVE_ETA_REFRESH_MS while moving. Async, non-blocking, failures ignored.
function refreshLiveEta(last, now){
  if (!isTrafficAware() || !state.destination || !last) return;
  if (state.inPitStop || (last.speed || 0) < PIT_SPEED_MPS) return; // don't burn calls while parked
  if (state._lastEtaFetchT && now - state._lastEtaFetchT < LIVE_ETA_REFRESH_MS) return;
  state._lastEtaFetchT = now;
  fetchRoute(
    { lat: last.lat, lng: last.lon },
    { lat: state.destination.lat, lng: state.destination.lng }
  ).then(r => {
    if (r && r.durationSec > 0){ state.liveEtaSec = r.durationSec; state.liveEtaFetchedAt = Date.now(); }
  }).catch(() => {});
}

export function updateLiveUI(){
  // Persist every 30s so iOS reload can recover the drive
  const now = Date.now();
  if (!state._lastSave || now - state._lastSave > 30000){
    state._lastSave = now;
    persistActiveDrive();
  }

  // The newest GPS sample. currentSpeedMps() reads it too, but several things
  // below need the whole sample (position, harshness, accelerations), not just
  // the speed — this declaration was deleted when the speed read was extracted,
  // which left four uses of `last` undeclared and threw on every tick of a live
  // drive. Nothing caught it: updateLiveUI only runs while actually recording.
  const last = state.samples[state.samples.length - 1];

  const speedMps = currentSpeedMps();
  $('#live-speed').textContent = Math.round(mpsToMph(speedMps));

  // G-force value (shown as text in bottom-right stat)
  const gVal = state.lastMotionG
    ? state.lastMotionG.toFixed(2)
    : (last ? Math.min(2.5, (last.harshness||0)/9.81).toFixed(2) : '0.00');
  const gEl = $('#live-g');
  if (gEl) gEl.textContent = gVal + 'G';

  const la  = last ? (last.longAccel || 0) : 0;
  const ra  = last ? (last.latAccel  || 0) : 0;
  const isBrake = la < -0.5, isAccel = la > 0.5;

  // Live score — single source of truth: the same analyzeDrive engine used for
  // the post-drive score, recomputed ~1×/s on the drive so far. (The old
  // cumulative-penalty model decayed to 0 on any long drive; see drive.js.)
  const scoreEl = document.getElementById('live-score');
  {
    const nowMs = Date.now();
    // analyzeDrive(buildDriveFromState()) re-maps EVERY sample + event into a
    // fresh drive object and re-runs the 7-dimension analysis over the whole
    // drive. That cost grows every minute, and at 1×/s it's the single biggest
    // sustained CPU draw of the record screen. 2.5s keeps the number visibly
    // live while cutting that work ~60%. (The final score at stop is unchanged.)
    if (!state._lastLiveScoreT || nowMs - state._lastLiveScoreT > 2500){
      state._lastLiveScoreT = nowMs;
      if (state.samples.length >= 3){
        const drive = buildDriveFromState();
        const a = analyzeDrive(drive);
        if (nowMs - (state._lastCueT || 0) > CUE_REFRESH_MS){
          state._lastCueT = nowMs;
          state.liveCue = liveCue(drive);
        }
        // Eased in from the lifetime score, so the early swings don't show.
        // The saved score at the end is this drive's own, unblended.
        const w = state.simulated ? 1 : Math.min(1, movingSecondsSoFar(state.samples) / LIVE_SCORE_BLEND_SEC);
        state.liveScore = Math.round(state.driveStartScore + (a.score - state.driveStartScore) * w);
        // Same analysis feeds the Stops stat and the stop markers on the inputs ribbon.
        state.liveStops = a.fullStops;
        // analyzeDrive works on start-relative times; the ribbon draws on the wall clock.
        state.liveStopMarkers = a.stopMarkers.map(m => ({ ...m, t: m.t + state.startTime }));
      }
    }
    if (scoreEl) scoreEl.textContent = state.liveScore;
  }

  // Push to the Lock Screen / Dynamic Island / CarPlay / Apple Watch (throttled
  // inside the service; no-op off native iOS).
  updateDriveActivity({ score: state.liveScore, speedMph: Math.round(mpsToMph(speedMps)), cue: state.liveCue });

  // Arc gauge: fill dashoffset from score, color + glow from driving state
  const arcProgress = document.getElementById('arc-progress');
  const arcSvg      = document.getElementById('arc-svg');
  if (arcProgress && arcSvg && !arcProgress._eventLock){
    arcProgress.style.strokeDashoffset = String(499.2 * (1 - state.liveScore / 100));
    const arcColor = isBrake ? 'rgba(224,59,47,.92)' : isAccel ? 'rgba(63,196,106,.92)' : 'rgba(242,241,238,.9)';
    const glowCol  = isBrake ? 'rgba(224,59,47,.5)'  : isAccel ? 'rgba(63,196,106,.5)'  : 'rgba(242,241,238,.28)';
    arcProgress.setAttribute('stroke', arcColor);
    arcSvg.style.filter = `drop-shadow(0 0 10px ${glowCol})`;
  }

  // G-force radar dot: x=lateral, y=longitudinal (accel=up, brake=down)
  const radarDot = document.getElementById('g-radar-dot');
  if (radarDot){
    const maxG = 1.4;
    const xPct = 50 + clamp(ra / maxG, -1, 1) * 36;
    const yPct = 50 - clamp(la / maxG, -1, 1) * 36;
    radarDot.style.left       = xPct + '%';
    radarDot.style.top        = yPct + '%';
    radarDot.style.background = isBrake ? 'rgba(224,59,47,.95)' : isAccel ? 'rgba(63,196,106,.95)' : 'rgba(242,241,238,.95)';
    radarDot.style.boxShadow  = isBrake ? '0 0 8px rgba(224,59,47,.7)' : isAccel ? '0 0 8px rgba(63,196,106,.7)' : '0 0 8px rgba(242,241,238,.5)';
  }

  // G-force radar container state glow
  const radar = document.getElementById('g-radar');
  if (radar){
    radar.classList.toggle('state-brake',  isBrake);
    radar.classList.toggle('state-accel',  !isBrake && isAccel);
    radar.classList.toggle('state-smooth', !isBrake && !isAccel);
  }

  // Screen-level state class: drives the edge-glow color (smooth/braking/accel)
  {
    const screenEl = document.getElementById('screen-record');
    if (screenEl){
      screenEl.classList.toggle('braking', isBrake);
      screenEl.classList.toggle('accel',   !isBrake && isAccel);
      screenEl.classList.toggle('smooth',  !isBrake && !isAccel);
    }
  }

  // Directional edge glows — top=brake, bottom=accel, right/left=turn direction.
  // `la` is +accel/−brake, `ra` is +right/−left (m/s²).
  setEdgeGlow('eg-top',    la < 0 ? -la : 0);
  setEdgeGlow('eg-bottom', la > 0 ?  la : 0);
  setEdgeGlow('eg-right',  ra > 0 ?  ra : 0);
  setEdgeGlow('eg-left',   ra < 0 ? -ra : 0);

  // Off-screen needle — JS compat
  const needle = document.getElementById('live-g-needle');
  if (needle){ needle.style.left = (50 + clamp(la / 6, -1, 1) * 44) + '%'; }

  // Duration
  $('#live-time').textContent = fmtClock(Date.now() - state.startTime);

  // Destination Drive: live pace strip — locked target clock time + a rough
  // ahead/behind estimate based on straight-line distance remaining vs. the
  // buffered ETA. Hidden entirely for normal (no-destination) drives.
  updatePaceStrip(last, now);

  // Avg speed + distance share one pass over the samples. This reduce ran
  // twice per tick (once here, once for distance), 5×/s, growing with the
  // drive — now it runs once and both readouts derive from it.
  const avgMps = state.samples.length
    ? state.samples.reduce((s, x) => s + (x.speed || 0), 0) / state.samples.length
    : 0;
  $('#live-avg-speed').textContent = Math.round(avgMps * 2.23694);

  // Distance (avg speed × elapsed time, converted to miles) — reuses avgMps
  // from the single pass above.
  const distEl = document.getElementById('live-distance');
  if (distEl){
    const elapsedSecs = (Date.now() - state.startTime) / 1000;
    distEl.textContent = (avgMps * elapsedSecs / 1609.34).toFixed(1);
  }

  updateRoadUI();
  hudTick(state);

  // Sensor debug chart: only sample + redraw while the panel is actually open.
  // This was redrawing a hidden <canvas> 5×/s for the whole drive — a canvas
  // clear + six lane traces every 200ms with nobody looking — which is pure
  // heat. When collapsed (the normal driving state) it now does nothing.
  const debugPanel = document.getElementById('debug-panel');
  if (debugPanel && debugPanel.classList.contains('open')){
    pushDebugSample(state);
    renderDebugChart(document.getElementById('debug-canvas'));
    updateDebugLegend(document.getElementById('debug-legend'));
  }
}

/**
 * How fast the car is going right now, in m/s.
 *
 * Prefers the car's own speed when the dongle is connected: OBD reads true wheel
 * speed, where GPS is a lagging, smoothed derivative of position. Falls back to
 * GPS the instant OBD has no fresh reading, so a dropped dongle mid-drive
 * degrades to the old behaviour rather than freezing the number.
 */
export function currentSpeedMps(){
  const last = state.samples[state.samples.length - 1];
  const obdFresh = state.obd && state.obd.speedMps != null && (Date.now() - state.obd.at) < 2000;
  return obdFresh ? state.obd.speedMps : (last ? last.speed || 0 : 0);
}

export function startRecording(){
  resetState();

  // Destination Drive: apply the pending pick (held outside `state` since
  // resetState() just nulled state.destination/targetEtaSec/etc.) now that
  // the reset is done.
  const { picked, route } = getPendingDestination();
  if (picked){
    state.destination    = picked;
    state.targetEtaSec   = route?.durationSec ?? null;
    state.routeDistanceM = route?.distanceM ?? null;
    state.routeGeometry  = route?.geometry ?? null;
  }

  state.recording = true;
  setCarWakeRecording(true);   // no "tap to start" nudge mid-drive
  state.simulated = false;
  state.startTime = Date.now();
  // Fix 1: show an explicit "acquiring" state instead of a silent 0/--/ticking
  // clock until the first real GPS sample arrives (see markGpsAcquired above).
  $('#rec-source').textContent = 'Acquiring GPS…';
  document.getElementById('gps-acquiring')?.classList.remove('hidden');
  showScreen('record');
  clearDebugBuffers();
  wireDebugPanel();
  renderRecAvatar();

  // ── Phase 0: detect if already moving (skip stability wait if so) ────────
  // requestPermissions:false — the drive watcher below owns the permission ask;
  // two simultaneous asks can make iOS drop the 'Always' one.
  getCurrentPositionOnce({ timeout: 2000, maximumAge: 2000, requestPermissions: false }).then(p => {
    const spd = p.coords.speed;
    if (spd != null && !Number.isNaN(spd) && spd > 2.2){
      setCalibUI('moving');
    }
  }).catch(() => {});

  state.tickInterval = setInterval(updateLiveUI, 200);
  startAutoEndWatch();
  state.liveStops = 0; state.liveStopMarkers = [];
  state.liveCue = ''; state._lastCueT = 0;
  hudStart();
  musicStart();
  startDriveActivity({ score: 0, speedMph: 0 }); // Lock Screen / Dynamic Island (iOS 16.1+ native only)

  if ('wakeLock' in navigator){
    navigator.wakeLock.request('screen')
      .then(wl => { state.wakeLock = wl; })
      .catch(() => {});
  }

  if (!navigator.geolocation){
    showToast('No geolocation available — try the replay demo instead.', 'error');
    stopRecording();
    return;
  }
  // Background-aware location: on native this keeps full-rate GPS alive even
  // when the app is backgrounded (screen off, in Maps), so a drive no longer
  // comes back as a sparse straight line. Web falls back to watchPosition.
  state.gpsWatchActive = true;
  startLocationWatch(
    pos => onGpsUpdate(pos, {
      flashEvent,
      setCalibUI,
      calibrateAxes,
      onFirstSample: markGpsAcquired,
    }),
    err => {
      console.warn('GPS error', err);
      if (err.code === 1) {
        showToast('Location permission denied. Enable it in Settings to record a drive.', 'error');
        stopRecording();
      }
    },
  );

  // Initialise peak-hold window to now
  state.peakWindowMs = Date.now();

  // Start calibration window
  calib.active    = true;
  calib.startTime = Date.now();
  setCalibUI('calibrating');

  beginRawCapture(state.startTime);
  state.motionHandler = createMotionHandler({ flashEvent });
  // Prefer native Core Motion on iOS (zero permission prompts); fall back to the
  // web devicemotion stream everywhere else, or if the native plugin is missing.
  if (nativeMotionAvailable()){
    startNativeMotion(state.motionHandler).then(ok => {
      if (!ok) window.addEventListener('devicemotion', state.motionHandler);
    });
  } else {
    window.addEventListener('devicemotion', state.motionHandler);
  }
}

// ── Auto-end when the engine goes off (OBD) ─────────────────────────────────────
// With a dongle connected, a lost link or RPM 0 while PARKED means the drive is
// probably over. We ASK ("End this drive?") rather than act, and learn from the
// answer: a wrong call lengthens the wait, a run of right ones shortens it and
// eventually earns the right to stop asking. The judgement lives in
// services/autoEnd.js (when) and services/autoEndLearn.js (how it adapts); this
// feeds the monitor once a second and runs the question.
const ASK_TIMEOUT_MS = 3_000;        // "Ending your drive 3, 2, 1": no tap → end
let autoEndMonitor = null;
let autoEndTimer   = null;
let asking         = null;           // { reason, since } while the prompt is up

function startAutoEndWatch(){
  stopAutoEndWatch();
  // Waits tuned by this driver's earlier answers. A car that has shown it has no
  // start-stop only reads RPM 0 when it's really off, so 3 s is enough.
  const cfg = tunedConfig(loadLog());
  if (carHasStartStop() === false) cfg.RPM_ZERO_PARKED_MS = Math.min(cfg.RPM_ZERO_PARKED_MS, 3_000);
  autoEndMonitor = createAutoEndMonitor(cfg);
  autoEndTimer = setInterval(checkAutoEnd, 1000);
}
function stopAutoEndWatch(){
  if (autoEndTimer){ clearInterval(autoEndTimer); autoEndTimer = null; }
  autoEndMonitor = null;
  asking = null;
  closeAutoEndPrompt();
}

function finishAutoEnd(end, answer){
  // Remember how this drive ended, on the drive itself, then end where the car stopped.
  state.endedBy = { reason: end.reason, answer };
  stopRecording({ trimToMs: end.restAt + AUTO_END.TAIL_KEEP_MS });
}

function answerAutoEnd(end, answer){
  asking = null;
  recordOutcome({ reason: end.reason, answer, parkedMs: Date.now() - end.restAt });
  if (answer === 'keep' || answer === 'moved'){ autoEndMonitor?.dismiss(); return; }
  finishAutoEnd(end, answer);
}

function checkAutoEnd(){
  if (!state.recording || state.simulated || !autoEndMonitor) return;
  const last = state.samples[state.samples.length - 1];
  // Straight from the adapter: when RPM last answered, and when it last didn't.
  const obd  = getObdLatest();
  const end = autoEndMonitor.tick({
    now: Date.now(),
    linked: isObdConnected(),
    rpm:   obd.rpm ?? null,
    obdAt: obd.rpmAt || null,
    rpmMisses: obd.rpmMisses || 0,
    gpsSpeedMps: last ? last.speed : null,
    gpsAt:       last ? last.t     : null,
  });

  if (asking){
    // The car drove off, or the engine computer answered again (start-stop at a
    // light, a dropped read): we were wrong, and the question is moot.
    const back = (asking.reason === 'ecu-silent' && obd.rpmAt > asking.openedAt)
              || (asking.reason === 'engine-off' && obd.rpmAt > asking.openedAt && obd.rpm > 0)
              || (asking.reason === 'link-lost' && isObdConnected());
    if (!autoEndMonitor.parked || back){
      const a = asking; asking = null;
      closeAutoEndPrompt();
      answerAutoEnd(a, 'moved');
    }
    return;
  }
  if (!end) return;

  // Always the 3-second countdown, even for a signal that has earned trust: it
  // costs nothing to wait 3 seconds, and it's the driver's one chance to say no.
  asking = { ...end, openedAt: Date.now() };
  showAutoEndPrompt({
    reason: end.reason,
    timeoutMs: ASK_TIMEOUT_MS,
    onEnd:     () => answerAutoEnd(end, 'end'),
    onKeep:    () => answerAutoEnd(end, 'keep'),
    onTimeout: () => answerAutoEnd(end, 'timeout'),
  });
}

export function stopRecording(opts){
  // The drive is ending — any open "End this drive?" card is moot.
  closeEndConfirm();
  // Called with an {trimToMs} only by the engine-off auto-end; click handlers pass
  // an Event (or nothing), which has no such field and is ignored.
  const trimTo = opts && typeof opts.trimToMs === 'number' ? opts.trimToMs : null;
  state.recording = false;   // set immediately so persistActiveDrive can't re-save
  setCarWakeRecording(false);
  stopAutoEndWatch();
  hudStop();                 // persists a new personal-best streak
  musicStop();
  endDriveActivity({ score: state.liveScore });
  clearActiveDrive();
  if (state.gpsWatchActive){
    stopLocationWatch();
    state.gpsWatchActive = false;
  }
  if (state.motionHandler){
    // Covers both paths: native stream (iOS) and the web devicemotion listener.
    if (nativeMotionAvailable()) stopNativeMotion();
    window.removeEventListener('devicemotion', state.motionHandler);
    state.motionHandler = null;
  }
  if (state.simTimer){ clearTimeout(state.simTimer); state.simTimer = null; }
  if (state.tickInterval){ clearInterval(state.tickInterval); state.tickInterval = null; }
  if (state.wakeLock){ state.wakeLock.release().catch(() => {}); state.wakeLock = null; }
  state.recording = false;
  setCarWakeRecording(false);
  if (trimTo != null) trimDriveTail(state, trimTo);   // drop the parked tail before scoring
  const driveStart = state.startTime;
  const rawSaved = finishRawCapture();
  finalizeAndReview({
    onReview: (d) => { rawSaved.then(() => uploadPendingRaw()); renderReview(d); },
    onListUpdate: renderDriveList,
    // Fix 2: too-short drives used to strand the user on the record screen
    // with no feedback (finalizeAndReview returned early, silently).
    onTooShort: () => {
      rawSaved.then(() => discardRawCapture(driveStart));
      showScreen('home');
      showToast(state.simulated ? 'Demo ended early' : 'Drive too short to save — under 0.3 mi', 'error');
    },
  });
  showCarPromptIfNeeded();
  // Post-drive prompts (Q4): share & save for signed-out first drives, else a
  // light "what's your name?" capture. Delayed so the recap paints first and the
  // card lands on top of a real score.
  if (!state.simulated) setTimeout(() => runPostDrivePrompts(), 900);
}

export function startSimulatedDrive(){
  resetState();
  state.recording = true;
  setCarWakeRecording(true);   // no "tap to start" nudge mid-drive
  state.simulated = true;
  state.startTime = Date.now();
  $('#rec-source').textContent = 'Demo drive';
  hudStart();
  document.getElementById('gps-acquiring')?.classList.add('hidden');
  showScreen('record');

  state.tickInterval = setInterval(updateLiveUI, 200);

  const drive = buildDemoDrive();
  const SPEED = 10;
  let i = 0;
  const stepOne = () => {
    if (!state.recording) return;
    if (i >= drive.length){ stopRecording(); return; }
    const row = drive[i];
    const s = processSample({
      t: state.startTime + row.dt,
      lat: row.lat, lon: row.lon,
      speed: row.speed, heading: row.heading,
    }, state.samples[state.samples.length - 1]);
    state.samples.push(s);
    const evt = detectEvent(s, s.t);
    if (evt){
      state.events.push({ ...evt, t: s.t, lat: s.lat, lon: s.lon, speedMph: mpsToMph(s.speed) });
      flashEvent(evt.type, state.peakLat, evt.tier);
      // Note: speakEvent() is not defined anywhere in the codebase — this used
      // to throw a ReferenceError whenever a simulated drive hit an event.
    }
    state.lastMotionG = Math.min(2.5, s.harshness / 9.81);
    i += 1;
    const nextDt = i < drive.length ? (drive[i].dt - row.dt) : 50;
    state.simTimer = setTimeout(stepOne, Math.max(10, nextDt / SPEED));
  };
  stepOne();
}

export function buildDemoDrive(){
  const out = [];
  const START = { lat: 39.7446, lon: -104.9806 };
  let { lat, lon } = START;
  let speed = 0, heading = 90, t = 0;
  const HZ = 5, step = 1000 / HZ;

  const push = () => {
    out.push({ dt: t, lat, lon, speed: Math.max(0, speed), heading: (heading+360)%360 });
    const dtSec = 1/HZ;
    lat += Math.cos(heading*Math.PI/180) * speed * dtSec / 111111;
    lon += Math.sin(heading*Math.PI/180) * speed * dtSec / (111111 * Math.cos(lat*Math.PI/180));
    t += step;
  };

  for (let i = 0; i < 8*HZ; i++){ speed += 12/(8*HZ); push(); }
  for (let i = 0; i < 20*HZ; i++){ speed += (Math.random()-0.5)*0.06; push(); }
  for (let i = 0; i < 3*HZ; i++){ speed += 10/(3*HZ); push(); }
  for (let i = 0; i < 5*HZ; i++){ speed -= 7/(5*HZ); push(); }
  for (let i = 0; i < 10*HZ; i++){ speed += (Math.random()-0.5)*0.06; push(); }
  for (let i = 0; i < 3*HZ; i++){ heading += 90/(3*HZ); push(); }
  for (let i = 0; i < 12*HZ; i++){ speed += (Math.random()-0.5)*0.06; push(); }
  for (let i = 0; i < 6*HZ; i++){ speed += 5/(6*HZ); push(); }
  for (let i = 0; i < 2.5*HZ; i++){ speed -= 14/(2.5*HZ); push(); }
  for (let i = 0; i < 5*HZ; i++){ speed = Math.max(3, speed + (Math.random()-0.5)*0.1); push(); }
  for (let i = 0; i < 2.5*HZ; i++){ heading -= 80/(2.5*HZ); push(); }
  for (let i = 0; i < 6*HZ; i++){ speed += 12/(6*HZ); push(); }
  for (let i = 0; i < 18*HZ; i++){ speed += (Math.random()-0.5)*0.08; push(); }
  for (let i = 0; i < 6*HZ; i++){ speed = Math.max(0, speed - 15/(6*HZ)); push(); }

  return out;
}

export function wireStartButton(btnId){
  const btn = $(btnId);
  if (!btn) return;
  btn.addEventListener('click', async () => {
    // Native iOS reads motion through Core Motion (no permission, no prompt), so
    // skip the web DeviceMotionEvent gate entirely — startRecording() starts the
    // native stream. This is what makes it zero prompts, ever.
    if (nativeMotionAvailable()){
      motionActive = true;
      startRecording();
      return;
    }
    const needsPermission = typeof DeviceMotionEvent !== 'undefined' &&
                            typeof DeviceMotionEvent.requestPermission === 'function';
    if (needsPermission){
      // Already granted on a previous launch — never prompt again. Arm the
      // devicemotion stream at most ONCE per app launch (some iOS builds need a
      // single requestPermission() call per session to start firing events), then
      // every later drive starts silently.
      if (motionPermGranted()){
        motionActive = true;
        if (!motionArmedThisSession){
          motionArmedThisSession = true;
          await requestMotionPermissionIfNeeded();
        }
        startRecording();
        return;
      }
      $('#perm-modal').classList.remove('hidden');
      $('#perm-allow').onclick = async () => {
        $('#perm-modal').classList.add('hidden');
        const granted = await requestMotionPermissionIfNeeded();
        motionArmedThisSession = true;
        motionActive = !!granted;
        // Fix 5: denial still proceeds (never block recording) but the user
        // should know scoring degrades to GPS-only.
        if (!motionActive) showToast('Motion sensor off — scoring from GPS only.', '');
        startRecording();
      };
      $('#perm-skip').onclick = () => {
        $('#perm-modal').classList.add('hidden');
        motionActive = false;
        showToast('Motion sensor off — scoring from GPS only.', '');
        startRecording();
      };
      return;
    }
    // No permission prompt needed on this platform — devicemotion just works.
    motionActive = true;
    startRecording();
  });
}
