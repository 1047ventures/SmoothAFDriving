import { $, $$ } from '../utils/dom.js';
import { showScreen } from './router.js';
import { improvementVerdict } from '../services/improvement.js';
import { applyAnalysis, creditForcedStops } from '../services/drive.js';
import { openTrends } from './trends.js';
import { renderRewards, openLesson } from './rewards.js';
import { openBoss } from './boss.js';
import { openGhost } from './ghost.js';
import { settleDrills, drillRecapLine } from '../services/drills.js';
import { settleBosses, bossRecapLine, nameBoss } from '../services/bosses.js';
import { settleRuns, ghostRecapLine } from '../services/ghost.js';
import { pickGameLine } from '../services/gameLine.js';
import { analyzeDrive, drivingStyleVerdict, driveCoaching, destinationTier, momentumSeries, driveNarrative, driveFacts } from '../services/scoring.js';
import { mpsToMph, metersToMiles, fmtDuration, clamp, haversine } from '../utils/math.js';
import { forceSegmentColor, dimColor, scoreColor } from '../utils/color.js';
import { DIM_DISPLAY, APP_VERSION, ETA_BUFFER, TRAFFIC_FRESH_MS, TRAFFIC_MIN_TRIP_M, TRAFFIC_MIN_FREE_SEC } from '../constants.js';
import { loadDrives, loadDriverName, updateStoredDrive, recomputeLifetimeScore } from '../services/storage.js';
import { baseTiles } from '../utils/maptiles.js';
import { countCauses, describeCauses, describeCause, fetchStopFeatures } from '../services/signals.js';
import { showToast } from '../utils/toast.js';
import { engineerNotes, noteEvents } from '../services/engineerNotes.js';
import { resolveEventStreets } from '../services/streets.js';
import { fetchTrafficRatio } from '../services/routing.js';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

let mapInstance = null;
let mapLayers = [];
let reviewEventMarkers = { brake: [], accel: [], turn: [], stop: [] };
export let reviewDrive = null;
export let reviewAnalysis = null;

/**
 * Say WHY each stop happened — at a light, in the queue for one, at a stop sign,
 * or nothing on the map nearby — using OpenStreetMap's signal positions. Runs
 * after the recap has painted and fails soft: offline or blocked just means no
 * labels.
 *
 * Q4 "road's fault vs yours": the causes also feed the score — a stop you were
 * forced into (a light, its queue, a stop sign) is heavily discounted in momentum
 * (you can't will a red light green), while a stop with no signal nearby still
 * counts. We persist the causes and, if the credit moved the score, repaint the
 * recap once from the adjusted analysis.
 */
let _causeToken = 0;
async function annotateStopCauses(drive, analysis){
  const token = ++_causeToken;
  document.getElementById('rv-stopcauses')?.remove();
  const markers = analysis.stopMarkers || [];
  if (!markers.length || !drive.samples?.length) return;

  // Also runs from the drive's upload (one shared lookup), so this always hears
  // whether the credit moved the score, whichever of the two started it.
  const credit = await creditForcedStops(drive, markers);
  if (token !== _causeToken || !credit) return;                   // a newer recap opened, or no data
  const { causes, scoreChanged } = credit;
  if (scoreChanged){
    // Repaint with the credited score (the re-run finds causes already set, so it
    // settles there), but never pull someone back from wherever they've gone since.
    const onScreen = document.getElementById('screen-review')?.classList.contains('active')
      && reviewDrive?.startTime === drive.startTime;
    if (onScreen) renderReview(drive);
    return;
  }

  // Per-stop wording on the map markers.
  causes.forEach((k, i) => {
    const m = reviewEventMarkers.stop[i], s = markers[i];
    if (!m || !s) return;
    const secs = (s.durationMs / 1000).toFixed(s.durationMs < 10000 ? 1 : 0);
    m.setPopupContent(`<b>${escapeHtml(describeCause(k))}</b><br>${secs}s · approach ${s.speedMph} mph<br><span style="color:#8A8986">t+${fmtDuration(s.t)}</span>`);
  });

  // One line under the fact chips.
  const text = describeCauses(countCauses(causes));
  const factsEl = document.getElementById('rv-facts');
  if (!text || !factsEl) return;
  const note = document.createElement('div');
  note.id = 'rv-stopcauses';
  note.className = 'rv-stopcauses';
  note.textContent = `Why you stopped: ${text}`;
  factsEl.insertAdjacentElement('afterend', note);
}

/**
 * Engineer's notes: the moments that mattered and what to do next time. Each
 * note with a position is a button that flies the map to where it happened.
 * Rendered first without map features, then again once the road around the
 * brakes is known (so "it was traffic" vs "a light was ahead" can be said).
 */
function renderNotes(drive, analysis, features = null, places = null){
  const block = document.getElementById('rv-notes');
  const list  = document.getElementById('rv-notes-list');
  if (!block || !list) return;
  const notes = engineerNotes(drive, analysis, features, places);
  block.style.display = notes.length ? '' : 'none';
  list.innerHTML = notes.map((n, i) => {
    const located = n.lat != null && n.lon != null;
    const tag = located ? 'button' : 'div';
    const at  = located ? ` data-lat="${n.lat}" data-lon="${n.lon}"` : '';
    return `<${tag} class="rv-note rv-note--${n.tone}"${at}><span class="rv-note-n">0${i + 1}</span>` +
      `<span class="rv-note-txt"><span class="rv-note-title">${escapeHtml(n.title)}</span>` +
      `<span class="rv-note-body">${escapeHtml(n.body)}</span></span></${tag}>`;
  }).join('');
  list.querySelectorAll('button.rv-note').forEach(b => {
    b.onclick = () => { if (mapInstance) mapInstance.setView([+b.dataset.lat, +b.dataset.lon], 17, { animate: true }); };
  });
}

let _noteToken = 0;
async function annotateNoteCauses(drive, analysis){
  const token = ++_noteToken;
  if (!drive.samples?.length) return;
  const id = drive.startTime ?? drive.id ?? drive.ts;
  // Only the worst brake is ever explained, so only its surroundings are fetched.
  const worst = (drive.events || []).filter(e => e.type === 'brake' && e.lat != null && e.lon != null)
    .sort((a, b) => (b.severity || 0) - (a.severity || 0))[0];
  // Two independent lookups (light/sign ahead of the brake; street names for the notes' events).
  const [features, places] = await Promise.all([
    worst ? fetchStopFeatures(`${id}:ev`, [{ lat: worst.lat, lon: worst.lon }]) : null,
    resolveEventStreets(`${id}:st`, drive.samples, noteEvents(drive).map(n => n.worst)),
  ]);
  if (token !== _noteToken || (features == null && places == null)) return;   // a newer recap opened, or no data
  renderNotes(drive, analysis, features, places);
}

// Traffic is read once, right after the drive (live traffic later would describe
// a different road), from Mapbox: live-traffic time ÷ open-road time for the trip.
// It feeds the points bonus and the notes, never the score.
const _trafficInFlight = new Set();
async function annotateTraffic(drive, analysis){
  if (drive.traffic !== undefined || drive.simulated || drive.startTime == null) return;
  if (_trafficInFlight.has(drive.startTime)) return;
  const ended = drive.startTime + (drive.durationMs || 0);
  if (Date.now() - ended > TRAFFIC_FRESH_MS) return;
  const pts = (drive.samples || []).filter(s => s.lat != null && s.lon != null);
  if (pts.length < 2) return;
  const a = pts[0], b = pts[pts.length - 1];
  _trafficInFlight.add(drive.startTime);
  try {
    // A loop that ends where it started has no start→end trip to price: the
    // ratio of two few-second routes is noise, so record "no reading" instead.
    const tripM = haversine(a, b);
    const tr = tripM >= TRAFFIC_MIN_TRIP_M
      ? await fetchTrafficRatio({ lat: a.lat, lng: a.lon }, { lat: b.lat, lng: b.lon })
      : null;
    if (drive.traffic !== undefined) return;
    if (!tr && tripM >= TRAFFIC_MIN_TRIP_M) return;          // network/API failure: retry on next open
    drive.traffic = tr && tr.freeSec >= TRAFFIC_MIN_FREE_SEC ? { ...tr, at: Date.now() } : null;
    if (!drive.traffic){ updateStoredDrive(drive); return; }   // remember "no reading"; nothing to rescore
    // Heavy traffic lifts the score and the points: rescore through the one path
    // (keeps any ETA clock and stop-cause credit), save, follow through to lifetime.
    const before = `${drive.score}|${drive.points?.total}`;
    applyAnalysis(drive, analyzeDrive(drive));
    updateStoredDrive(drive);
    recomputeLifetimeScore();
    // Repaint only if something visible changed AND this drive's recap is still
    // the one on screen — never pull the user back, never swap in another drive.
    const onScreen = document.getElementById('screen-review')?.classList.contains('active')
      && reviewDrive?.startTime === drive.startTime;
    if (!onScreen) return;
    if (`${drive.score}|${drive.points?.total}` !== before) renderReview(drive);
    else { renderFacts(drive, analysis); renderNotes(drive, analysis); annotateNoteCauses(drive, analysis); }
  } finally {
    _trafficInFlight.delete(drive.startTime);
  }
}

function renderFacts(drive, analysis){
  const factsEl = document.getElementById('rv-facts');
  if (!factsEl) return;
  factsEl.innerHTML = driveFacts(drive, analysis).map(f =>
    `<span class="rv-fact"><span class="rv-fact-v">${escapeHtml(f.value)}</span>${f.unit ? `<span class="rv-fact-u">${escapeHtml(f.unit)}</span>` : ''}<span class="rv-fact-l">${escapeHtml(f.label)}</span></span>`
  ).join('');
}

// The recap's one game line: whichever game has the most interesting thing to
// say about this drive. Games stay out of the score; this only reports them.
const GAME_LABEL = { drill: 'Drill', boss: 'Boss', ghost: 'Ghost' };
function renderGameLine(drive){
  const el = document.getElementById('rv-game');
  if (!el) return;
  const stored = loadDrives(), all = stored.filter(d => d.score != null);
  const bosses = settleBosses(stored);
  const line = drive.simulated ? null : pickGameLine([
    bossRecapLine(bosses, drive),
    ghostRecapLine(settleRuns(stored), drive),
    drillRecapLine(settleDrills(all), drive, all[0]?.startTime === drive.startTime),
  ]);
  el.innerHTML = line ? `<b>${GAME_LABEL[line.game]} · ${escapeHtml(line.title)}:</b> ${escapeHtml(line.text)}` : '';
  el.onclick = !line ? null : () => {
    if (line.game === 'ghost'){ openGhost(line.route); return; }
    renderRewards(); showScreen('rewards');
    if (line.game === 'boss') openBoss(); else openLesson(line.habit);
  };
  // A new boss gets its street name a moment later.
  if (line?.game === 'boss' && bosses.active && !bosses.active.name){
    nameBoss().then(n => { if (n && reviewDrive === drive) renderGameLine(drive); });
  }
}

export function renderReview(drive){
  showScreen('review');
  reviewDrive = drive;

  const analysis = analyzeDrive(drive);
  reviewAnalysis = analysis;

  // ── Narrative recap — the story of the drive, up top ────────────────────────
  {
    const narrEl = document.getElementById('rv-narrative');
    if (narrEl){
      // Cross-drive context: how many drives, your usual score, and how often
      // you've run roughly this route (similar duration ±40%).
      const others = loadDrives().filter(d => d.score != null && d.startTime !== drive.startTime);
      const thisDur = drive.durationMs || 0;
      const similar = others.filter(d => {
        const dur = d.durationMs || 0;
        return dur > 0 && Math.abs(dur - thisDur) / Math.max(thisDur, dur) < 0.4;
      });
      const ctx = {
        driveCount: others.length + 1,
        avgScore: others.length ? Math.round(others.reduce((s, d) => s + d.score, 0) / others.length) : null,
        similarRouteCount: similar.length,
      };
      narrEl.textContent = driveNarrative(drive, analysis, loadDriverName(), ctx).join(' ');
    }
    // Where you're heading — only on your newest drive, where "your last 5"
    // includes the one you're looking at. On an old drive it would be about
    // drives that hadn't happened yet.
    const progEl = document.getElementById('rv-progress');
    if (progEl){
      const all = loadDrives().filter(d => d.score != null);
      const v = all[0]?.startTime === drive.startTime ? improvementVerdict(all) : null;
      const show = v && (v.status === 'improving' || v.status === 'slipping');
      const slip = show && v.status === 'slipping';
      // "over your last N drives" frames it as a trend, so it can't read as a
      // verdict on this one drive when the narrative above just called it clean.
      progEl.innerHTML = show
        ? `<em>${escapeHtml(v.headline)}</em> — ${escapeHtml(v.detail)}.${slip && v.tip ? ' ' + escapeHtml(v.tip) : ''}`
        : '';
      progEl.className = 'rv-progress' + (slip ? ' rv-progress--slip' : '') + (show && v.trend ? ' rv-progress--tap' : '');
      progEl.onclick = show && v.trend ? () => openTrends(v.trend) : null;
    }
    renderGameLine(drive);
    // Numbers pulled out of the prose into a compact facts row.
    renderFacts(drive, analysis);
  }

  // A demo drive isn't a result to keep or pass around.
  document.getElementById('btn-share-drive')?.classList.toggle('hidden', !!drive.simulated);
  document.getElementById('rv-export-btn')?.classList.toggle('hidden', !!drive.simulated);
  const exportBtn = document.getElementById('rv-export-btn');
  if (exportBtn) {
    exportBtn.onclick = () => exportDrive(drive, analysis);
  }

  // ── Header ─────────────────────────────────────────────────────────────────
  const when = new Date(drive.startTime);
  $('#review-when').textContent =
    drive.simulated ? 'Demo drive · not saved' :
    when.toLocaleDateString([], {month:'short', day:'numeric', year:'numeric'}) +
    ' · ' + when.toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});

  // ── Score ──────────────────────────────────────────────────────────────────
  const scoreEl = document.getElementById('score-header-btn');
  // Headline is the composite (smoothness + clock bonus). Falls back to the
  // freshly analyzed smoothness for old drives with no stored composite.
  if (scoreEl) scoreEl.textContent = drive.score ?? analysis.score;

  // ── Destination Drive two-axis result ───────────────────────────────────────
  {
    const dr = document.getElementById('dest-result');
    if (drive.effectiveness != null) {
      dr?.classList.remove('hidden');
      const effEl = document.getElementById('dest-eff-val');
      if (effEl) effEl.textContent = drive.effectiveness;
      const epcEl = document.getElementById('dest-epc-val');
      if (epcEl) epcEl.textContent = drive.efficiency ?? drive.score;
      const tierEl = document.getElementById('dest-tier');
      if (tierEl) tierEl.textContent = destinationTier(drive.effectiveness, drive.efficiency ?? drive.score) ?? '—';
      // On-time / late delta vs buffered target
      const targetMs = drive.targetEtaSec ? drive.targetEtaSec * (drive.etaBuffer ?? ETA_BUFFER) * 1000 : null;
      const sub = document.getElementById('dest-eff-sub');
      if (sub) {
        if (targetMs) {
          const diff = drive.durationMs - targetMs;   // + late, - early
          sub.textContent = diff <= 0 ? 'on time' : `${fmtDuration(diff)} after the ETA`;
        } else {
          sub.textContent = '';
        }
      }
    } else {
      dr?.classList.add('hidden');
    }
  }

  // ── Events — show all detected events in chips; only tier 2+ affect score ──
  $('#ev-brake').textContent = drive.events.filter(e => e.type === 'brake').length;
  $('#ev-accel').textContent = drive.events.filter(e => e.type === 'accel').length;
  $('#ev-turn').textContent  = drive.events.filter(e => e.type === 'turn').length;
  $('#ev-stop').textContent  = analysis.stopMarkers.length;

  // ── Stat strip ─────────────────────────────────────────────────────────────
  $('#r-distance').textContent = metersToMiles(drive.distanceMeters).toFixed(1);
  $('#r-duration').textContent = fmtDuration(drive.durationMs);
  $('#r-topspeed').textContent  = Math.round(mpsToMph(drive.topSpeedMps));
  const roadEl = $('#r-road-quality');
  if (roadEl && drive.samples.length){
    const avgRough = drive.samples.reduce((s,x) => s + (x.roadRoughness || 0), 0) / drive.samples.length;
    roadEl.textContent = avgRough < 0.15 ? 'Smooth' : avgRough < 0.5 ? 'Good' : avgRough < 1.0 ? 'Fair' : 'Rough';
    roadEl.style.color = avgRough < 0.15 ? 'var(--good)' : avgRough < 0.5 ? 'var(--sage)' : avgRough < 1.0 ? 'var(--warn)' : 'var(--danger)';
  }

  // ── Force timeline chart (hidden, kept for analysis sheet) ───────────────
  renderForceTimeline(drive);

  // ── v2 What Happened + Hardest Moment ──────────────────────────────────────
  {
    const brakes   = drive.events.filter(e => e.type === 'brake').length;
    const accels   = drive.events.filter(e => e.type === 'accel').length;
    const turns    = drive.events.filter(e => e.type === 'turn').length;
    const totalEvs = brakes + accels + turns;
    const distMi   = metersToMiles(drive.distanceMeters || 0);

    const smEl = document.getElementById('rv-smooth-main');
    if (smEl) smEl.textContent = totalEvs === 0
      ? 'Perfectly clean'
      : `${Math.max(0, distMi - totalEvs * 0.15).toFixed(1)} mi smooth`;

    const ssEl = document.getElementById('rv-smooth-sub');
    if (ssEl && drive.samples.length){
      const avgRough = drive.samples.reduce((s, x) => s + (x.roadRoughness || 0), 0) / drive.samples.length;
      ssEl.textContent = 'Road: ' + (avgRough < 0.15 ? 'Smooth' : avgRough < 0.5 ? 'Good' : avgRough < 1.0 ? 'Fair' : 'Rough');
    }

    const extremeBrakes = drive.events.filter(e => e.type === 'brake' && (e.tier || 2) >= 4).length;
    const extremeAccels = drive.events.filter(e => e.type === 'accel' && (e.tier || 2) >= 4).length;
    const extremeTurns  = drive.events.filter(e => e.type === 'turn'  && (e.tier || 2) >= 4).length;

    const emEl = document.getElementById('rv-events-main');
    if (emEl) emEl.textContent = totalEvs === 0 ? 'None'
      : brakes ? (extremeBrakes ? `${extremeBrakes} extreme brake${extremeBrakes !== 1 ? 's' : ''}${brakes > extremeBrakes ? ` + ${brakes - extremeBrakes} hard` : ''}` : `${brakes} hard brake${brakes !== 1 ? 's' : ''}`)
      : accels ? (extremeAccels ? `${extremeAccels} extreme accel${extremeAccels !== 1 ? 's' : ''}` : `${accels} hard accel${accels !== 1 ? 's' : ''}`)
      : (extremeTurns ? `${extremeTurns} extreme turn${extremeTurns !== 1 ? 's' : ''}` : `${turns} sharp turn${turns !== 1 ? 's' : ''}`);

    const esEl = document.getElementById('rv-events-sub');
    if (esEl) esEl.textContent = (accels && brakes)
      ? `${accels} accel · ${turns} turn${turns !== 1 ? 's' : ''}`
      : (turns && (brakes || accels)) ? `${turns} turn${turns !== 1 ? 's' : ''}` : '';

  }

  // ── Coaching persona card ──────────────────────────────────────────────────
  const coachingCard = document.getElementById('rv-coaching-card');
  if (coachingCard){
    const cards     = driveCoaching(analysis);
    const topCard   = cards && cards[0];
    const personaEl = document.getElementById('rv-coaching-persona');
    const tipEl     = document.getElementById('rv-coaching-tip');
    if (topCard){
      if (personaEl) personaEl.textContent = topCard.title || '';
      if (tipEl)     tipEl.textContent     = topCard.body  || '';
      coachingCard.style.display = 'block';
    } else {
      coachingCard.style.display = 'none';
    }
  }

  // ── Momentum line + best stretch ──────────────────────────────────────────
  renderMomentum(drive, analysis);

  // ── Engineer's notes (replace best stretch / hardest moment) ──────────────
  renderNotes(drive, analysis);
  annotateNoteCauses(drive, analysis);
  annotateTraffic(drive, analysis);

  // ── Route history comparison (collapsed by default) ───────────────────────
  const routeHistBlock = document.getElementById('rv-route-history');
  const routeRows      = document.getElementById('rv-route-rows');
  const routeToggle    = document.getElementById('rv-route-toggle');
  const routeCountEl   = document.getElementById('rv-route-count');
  const routeChevron   = document.getElementById('rv-route-chevron');
  if (routeHistBlock && routeRows){
    const allDrives = loadDrives().filter(d => d.score != null && d.startTime !== drive.startTime);
    const thisDur = drive.durationMs || 0;
    const similar = allDrives
      .filter(d => {
        const dur = d.durationMs || 0;
        return dur > 0 && Math.abs(dur - thisDur) / Math.max(thisDur, dur) < 0.4;
      })
      .sort((a, b) => b.startTime - a.startTime)
      .slice(0, 5);

    if (similar.length > 0){
      if (routeCountEl) routeCountEl.textContent = `${similar.length} drive${similar.length !== 1 ? 's' : ''} on this route`;
      routeRows.innerHTML = similar.map(d => {
        const diff  = d.score - drive.score;
        const delta = diff > 0 ? `+${diff}` : diff < 0 ? `${diff}` : '=';
        const cls   = diff > 0 ? 'up' : diff < 0 ? 'down' : 'same';
        const when  = new Date(d.startTime);
        const label = when.toLocaleDateString([], { month: 'short', day: 'numeric' });
        return `<div class="rv-route-row">
          <div class="rv-route-score" style="color:${scoreColor(d.score)}">${d.score}</div>
          <div class="rv-route-meta">${label} · ${fmtDuration(d.durationMs)}</div>
          <div class="rv-route-delta ${cls}">${delta}</div>
        </div>`;
      }).join('');
      routeRows.style.display = 'none'; // collapsed by default
      routeHistBlock.style.display = 'block';
      if (routeToggle){
        routeToggle.onclick = () => {
          const open = routeRows.style.display !== 'none';
          routeRows.style.display = open ? 'none' : 'block';
          if (routeChevron) routeChevron.style.transform = open ? '' : 'rotate(90deg)';
        };
      }
    } else {
      routeHistBlock.style.display = 'none';
    }
  }

  // ── Verdict + analysis sheet ──────────────────────────────────────────────
  const verdict = drivingStyleVerdict(analysis, drive);
  const vColor  = dimColor(analysis.score);

  const verdictTag = document.getElementById('score-verdict-tag');
  if (verdictTag) verdictTag.textContent = verdict.label;

  // Personal best on this route (similar duration ±40%)
  {
    const allDrives = loadDrives().filter(d => d.score != null && d.startTime !== drive.startTime);
    const thisDur = drive.durationMs || 0;
    const similar = allDrives.filter(d => {
      const dur = d.durationMs || 0;
      return dur > 0 && Math.abs(dur - thisDur) / Math.max(thisDur, dur) < 0.4;
    });
    analysis._personalBest = similar.length > 0 ? Math.max(...similar.map(d => d.score)) : null;
    analysis._personalBestDate = similar.length > 0
      ? similar.reduce((best, d) => d.score >= best.score ? d : best).startTime : null;
  }

  buildAnalysisSheet(drive, analysis, verdict, vColor);

  // Wire score number tap → open analysis sheet
  const scoreBtn = document.getElementById('score-header-btn');
  if (scoreBtn){
    scoreBtn.onclick = () => document.getElementById('analysis-sheet')?.classList.remove('hidden');
  }
  document.getElementById('as-close')?.addEventListener('click', () => {
    document.getElementById('analysis-sheet')?.classList.add('hidden');
  });

  // ── Map ────────────────────────────────────────────────────────────────────
  if (!mapInstance){
    mapInstance = L.map('map', { zoomControl: true, attributionControl: true, preferCanvas: true });
    baseTiles().addTo(mapInstance);
  } else {
    mapLayers.forEach(l => mapInstance.removeLayer(l));
    mapLayers = [];
  }

  if (drive.samples.length < 2) return;

  const hasPlannedRoute = Array.isArray(drive.routeGeometry) && drive.routeGeometry.length > 0;

  const boundsPts = drive.samples.map(s => [s.lat, s.lon]);
  if (hasPlannedRoute) boundsPts.push(...drive.routeGeometry);
  const bounds = L.latLngBounds(boundsPts);
  mapInstance.fitBounds(bounds, { padding: [40, 40] });

  // Planned route overlay — drawn first so it sits below the actual GPS track
  if (hasPlannedRoute){
    const plannedRoute = L.polyline(drive.routeGeometry, {
      color: '#8ab4f8', weight: 3, opacity: .5, dashArray: '6 8'
    }).addTo(mapInstance);
    mapLayers.push(plannedRoute);
  }

  for (let i = 1; i < drive.samples.length; i++){
    const a = drive.samples[i-1], b = drive.samples[i];
    const la = ((a.la || 0) + (b.la || 0)) / 2;
    const ra = ((a.ra || 0) + (b.ra || 0)) / 2;
    const seg = L.polyline([[a.lat, a.lon], [b.lat, b.lon]], {
      color: forceSegmentColor(la, ra), weight: 6, opacity: .95, lineCap: 'round', lineJoin: 'round'
    }).addTo(mapInstance);
    mapLayers.push(seg);
  }

  // Direction-of-travel arrows — ~7 evenly spaced along the route
  const smp = drive.samples;
  const step = Math.max(1, Math.floor(smp.length / 7));
  for (let i = step; i < smp.length - 1; i += step){
    const a = smp[i], b = smp[i + 1];
    const dy = b.lat - a.lat, dx = b.lon - a.lon;
    if (Math.abs(dy) < 1e-6 && Math.abs(dx) < 1e-6) continue;
    const deg = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    const arrow = L.marker([a.lat, a.lon], {
      icon: L.divIcon({
        className: '',
        html: `<div class="route-arrow" style="transform:rotate(${deg}deg)">▲</div>`,
        iconSize: [14, 14], iconAnchor: [7, 7]
      }),
      interactive: false
    }).addTo(mapInstance);
    mapLayers.push(arrow);
  }

  const first = drive.samples[0], last = drive.samples[drive.samples.length-1];
  [
    L.marker([first.lat, first.lon], { icon: L.divIcon({ className:'', html:'<div class="start-marker"></div>', iconSize:[14,14], iconAnchor:[7,7] }) }).addTo(mapInstance).bindPopup('Start'),
    L.marker([last.lat,  last.lon],  { icon: L.divIcon({ className:'', html:'<div class="end-marker"></div>',   iconSize:[14,14], iconAnchor:[7,7] }) }).addTo(mapInstance).bindPopup('End'),
  ].forEach(m => mapLayers.push(m));

  reviewEventMarkers = { brake: [], accel: [], turn: [], stop: [] };
  for (const s of analysis.stopMarkers){
    const secs = (s.durationMs / 1000).toFixed(s.durationMs < 10000 ? 1 : 0);
    const m = L.marker([s.lat, s.lon], {
      icon: L.divIcon({ className:'', html:`<div class="ev-marker stop-pill">${secs}s</div>`, iconSize:[52,24], iconAnchor:[26,12] })
    }).addTo(mapInstance);
    m.bindPopup(`<b>Full stop</b><br>${secs}s · approach ${s.speedMph} mph<br><span style="color:#8A8986">t+${fmtDuration(s.t)}</span>`);
    mapLayers.push(m);
    reviewEventMarkers.stop.push(m);
  }
  annotateStopCauses(drive, analysis);
  for (const e of drive.events){
    if (e.type === 'shift') continue;
    if ((e.tier || 2) < 3) continue; // only worst moments on map
    const glyph = e.type === 'brake' ? 'B' : e.type === 'accel' ? 'A' : 'T';
    const isExtreme = (e.tier || 2) >= 4;
    const label = isExtreme
      ? (e.type === 'brake' ? 'Extreme brake' : e.type === 'accel' ? 'Extreme acceleration' : 'Extreme turn')
      : (e.type === 'brake' ? 'Hard brake'    : e.type === 'accel' ? 'Hard acceleration'    : 'Sharp turn');
    const gVal  = e.la != null ? (Math.abs(e.la)/9.81).toFixed(2)
                : e.ra != null ? (Math.abs(e.ra)/9.81).toFixed(2)
                : (e.severity||1).toFixed(1);
    const markerSize = isExtreme ? 30 : 26;
    const m = L.marker([e.lat, e.lon], {
      icon: L.divIcon({ className:'', html:`<div class="ev-marker ${e.type}${isExtreme ? ' tier-4' : ''}">${glyph}</div>`, iconSize:[markerSize,markerSize], iconAnchor:[markerSize/2,markerSize/2] })
    }).addTo(mapInstance);
    if (e.type === 'brake'){
      m.on('click', () => showBrakeProfile(e, drive));
    } else {
      m.bindPopup(`<b>${label}</b><br>${e.speedMph} mph · ${gVal}G peak`);
    }
    mapLayers.push(m);
    if (reviewEventMarkers[e.type]) reviewEventMarkers[e.type].push(m);
  }

  setTimeout(() => mapInstance.invalidateSize(), 80);
}

// -------------------------------------------------------------------------
// Momentum line — smoothness score across the drive (the recap narrative)
// -------------------------------------------------------------------------
function momentumColor(score){
  return score >= 88 ? '#3FC46A' : score >= 72 ? '#E8B83A' : '#E03B2F';
}

function renderMomentum(drive, analysis){
  const block  = document.getElementById('rv-momentum');
  const canvas = document.getElementById('rv-momentum-canvas');
  if (!block || !canvas) return;
  const series = momentumSeries(drive);
  if (series.length < 4){ block.style.display = 'none'; return; }
  block.style.display = '';

  const avg = Math.round(series.reduce((s, p) => s + p.score, 0) / series.length);
  const low = series.reduce((m, p) => p.score < m.score ? p : m, series[0]);
  const subEl = document.getElementById('rv-momentum-sub');
  if (subEl) subEl.textContent = `avg ${avg} · low ${low.score}`;

  // Defer to next frame so the canvas has its laid-out width.
  requestAnimationFrame(() => {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.offsetWidth, H = canvas.offsetHeight;
    if (!W || !H) return;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);

    const pad = 4;
    const x = i => (i / (series.length - 1)) * (W - pad * 2) + pad;
    const y = v => H - pad - (clamp(v, 0, 100) / 100) * (H - pad * 2);

    // Gridlines at 50 / 90
    ctx.strokeStyle = 'rgba(242,241,238,.08)'; ctx.lineWidth = 1;
    [50, 90].forEach(v => { ctx.beginPath(); ctx.moveTo(pad, y(v)); ctx.lineTo(W - pad, y(v)); ctx.stroke(); });

    // Gradient fill under the line
    ctx.beginPath();
    ctx.moveTo(x(0), H - pad);
    series.forEach((p, i) => ctx.lineTo(x(i), y(p.score)));
    ctx.lineTo(x(series.length - 1), H - pad);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, 0, H);
    const ac = momentumColor(avg);
    g.addColorStop(0, ac + '55'); g.addColorStop(1, ac + '05');
    ctx.fillStyle = g; ctx.fill();

    // The line itself, colour segments by local score
    ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (let i = 1; i < series.length; i++){
      ctx.beginPath();
      ctx.moveTo(x(i - 1), y(series[i - 1].score));
      ctx.lineTo(x(i), y(series[i].score));
      ctx.strokeStyle = momentumColor((series[i - 1].score + series[i].score) / 2);
      ctx.stroke();
    }

    // Mark the lowest point (the dip)
    const li = series.indexOf(low);
    ctx.fillStyle = momentumColor(low.score);
    ctx.beginPath(); ctx.arc(x(li), y(low.score), 3.5, 0, Math.PI * 2); ctx.fill();
  });
}

// -------------------------------------------------------------------------
// Analysis sheet builder — all 20 stats
// -------------------------------------------------------------------------
function buildAnalysisSheet(drive, analysis, verdict, vColor){
  const asVerdict = document.getElementById('as-verdict-label');
  const asSub     = document.getElementById('as-verdict-sub');
  if (asVerdict){ asVerdict.textContent = verdict.label; asVerdict.style.color = vColor; }
  if (asSub) asSub.textContent = verdict.sub;

  function flyTo(lat, lon){
    document.getElementById('analysis-sheet')?.classList.add('hidden');
    if (mapInstance) mapInstance.setView([lat, lon], 17, { animate: true });
  }
  function fmtSecs(s){ return s >= 60 ? `${Math.floor(s/60)}m ${s%60}s` : `${s}s`; }

  // ── Peak Forces ───────────────────────────────────────────────────────────
  const peaksEl = document.getElementById('as-peaks');
  if (peaksEl){
    const rows = [
      { label:'Braking',   peak:analysis.peakBrakeG, avg:analysis.avgBrakeG, ev:analysis.peakBrakeEv, color:'var(--danger)' },
      { label:'Cornering', peak:analysis.peakTurnG,  avg:analysis.avgTurnG,  ev:analysis.peakTurnEv,  color:'var(--gold)'   },
      { label:'Accel',     peak:analysis.peakAccelG, avg:analysis.avgAccelG, ev:analysis.peakAccelEv, color:'var(--warn)'   },
    ];
    peaksEl.innerHTML = rows.map(r => {
      const hasPeak = r.peak != null;
      return `<div class="as-peak-row">
        <div class="as-peak-label">${r.label}</div>
        <div class="as-peak-nums">
          <span class="as-peak-val" style="color:${hasPeak ? r.color : 'rgba(242,241,238,.2)'}">${hasPeak ? r.peak + 'G' : '—'}</span>
          ${hasPeak && r.avg ? `<span class="as-peak-avg">avg ${r.avg}G</span>` : ''}
        </div>
        ${hasPeak && r.ev ? `<button class="as-map-btn" data-lat="${r.ev.lat}" data-lon="${r.ev.lon}">map ›</button>` : '<div></div>'}
      </div>`;
    }).join('');
    peaksEl.querySelectorAll('.as-map-btn').forEach(btn => {
      btn.onclick = () => flyTo(+btn.dataset.lat, +btn.dataset.lon);
    });
  }

  // ── Drive Scores (7 dims) ─────────────────────────────────────────────────
  const dimsEl = document.getElementById('as-dims-list');
  if (dimsEl){
    dimsEl.innerHTML = DIM_DISPLAY.map(({ key, label }) => {
      const val   = analysis.dims[key] || 0;
      const color = dimColor(val);
      return `<div class="as-dim">
        <div class="as-dim-score" style="color:${color}">${val}</div>
        <div class="as-dim-label">${label}</div>
      </div>`;
    }).join('');
  }

  // ── Speed & Flow ──────────────────────────────────────────────────────────
  const speedEl = document.getElementById('as-speed');
  if (speedEl){
    const topMph = Math.round(mpsToMph(drive.topSpeedMps || 0));
    const vsStr = analysis.avgVsLimit == null ? null
      : analysis.avgVsLimit > 0 ? `+${analysis.avgVsLimit} vs limit`
      : analysis.avgVsLimit < 0 ? `${analysis.avgVsLimit} vs limit`
      : 'at limit';
    const aboveStr = analysis.secAboveLimit != null && analysis.secAboveLimit > 0
      ? fmtSecs(analysis.secAboveLimit) + ' over' : null;
    const limitLbl = analysis.limitMph != null ? `Above ${analysis.limitMph} mph` : 'Above Limit';
    const cells = [
      { val:`${topMph} mph`, lbl:'Top Speed', sub:null, tapLat:drive.topSpeedLat, tapLon:drive.topSpeedLon },
      { val:`${analysis.avgSpeedMph || '—'} mph`, lbl:'Avg Speed', sub:vsStr, tapLat:null, tapLon:null },
      { val:analysis.speedStdDevMph != null ? `±${analysis.speedStdDevMph} mph` : '—', lbl:'Consistency', sub:null, tapLat:null, tapLon:null },
      { val:aboveStr || (analysis.limitMph != null ? '0s' : '—'), lbl:limitLbl, sub:null, tapLat:null, tapLon:null },
    ];
    speedEl.innerHTML = `<div class="as-stats-2">${cells.map(c => {
      const tap = c.tapLat != null;
      return `<div class="as-stat${tap ? ' tappable' : ''}"${tap ? ` data-lat="${c.tapLat}" data-lon="${c.tapLon}"` : ''}>
        <div class="as-stat-val">${c.val}</div>
        <div class="as-stat-lbl">${c.lbl}</div>
        ${c.sub ? `<div class="as-stat-sub">${c.sub}</div>` : ''}
      </div>`;
    }).join('')}</div>`;
    speedEl.querySelectorAll('.as-stat.tappable').forEach(el => {
      el.onclick = () => flyTo(+el.dataset.lat, +el.dataset.lon);
    });
  }

  // ── Smoothness ────────────────────────────────────────────────────────────
  const smoothEl = document.getElementById('as-smooth');
  if (smoothEl){
    const cells = [
      { val:analysis.smoothStreakMi != null ? `${analysis.smoothStreakMi} mi` : '—', lbl:'Clean Streak' },
      { val:analysis.coastPct != null ? `${analysis.coastPct}%` : '—',              lbl:'Coasting'     },
      { val:analysis.harshPerMi != null ? String(analysis.harshPerMi) : '—',        lbl:'Events / mi'  },
      { val:analysis.hardBrakeEntryMph != null ? `${analysis.hardBrakeEntryMph} mph` : '—', lbl:'Hard-Brake Entry' },
    ];
    smoothEl.innerHTML = `<div class="as-stats-2">${cells.map(c =>
      `<div class="as-stat">
        <div class="as-stat-val">${c.val}</div>
        <div class="as-stat-lbl">${c.lbl}</div>
      </div>`
    ).join('')}</div>`;
  }

  // ── Drive Context ─────────────────────────────────────────────────────────
  const ctxEl = document.getElementById('as-context');
  if (ctxEl){
    const pb    = analysis._personalBest;
    const pbDate = analysis._personalBestDate
      ? new Date(analysis._personalBestDate).toLocaleDateString([], { month:'short', day:'numeric' }) : '';
    let bestLine = 'First drive on this route';
    if (pb != null){
      const diff = analysis.score - pb;
      bestLine = diff > 0 ? 'New personal best ▲'
               : diff < 0 ? `Best: ${pb} (${pbDate})`
               : `Matched best: ${pb}`;
    }
    const grade = analysis.letterGrade || '—';
    const gradeColor = analysis.score >= 90 ? 'var(--good)' : analysis.score >= 75 ? 'var(--warn)' : 'var(--danger)';

    ctxEl.innerHTML = `
      <div class="as-grade-block">
        <span class="as-grade-letter" style="color:${gradeColor}">${grade}</span>
        <div class="as-grade-meta">
          <div class="as-stat-lbl">Drive Grade</div>
          <div class="as-grade-best">${bestLine}</div>
        </div>
      </div>
      <div class="as-stats-3" style="margin-top:8px">
        <div class="as-stat">
          <div class="as-stat-val">${analysis.shiftCount != null ? analysis.shiftCount : '—'}</div>
          <div class="as-stat-lbl">Shifts</div>
        </div>
        <div class="as-stat">
          <div class="as-stat-val">${analysis.fullStops}</div>
          <div class="as-stat-lbl">Full Stops</div>
          <div class="as-stat-sub">${analysis.stopsPerMile != null ? analysis.stopsPerMile.toFixed(1) + '/mi' : ''}</div>
        </div>
        <div class="as-stat">
          <div class="as-stat-val">${analysis.transitionScore || '—'}</div>
          <div class="as-stat-lbl">Transitions</div>
          <div class="as-stat-sub">jerk score</div>
        </div>
      </div>`;
  }
}


export function renderForceTimeline(drive){
  const canvas = document.getElementById('force-timeline-canvas');
  if (!canvas || !drive || drive.samples.length < 2) return;
  requestAnimationFrame(() => {
    const dpr   = window.devicePixelRatio || 1;
    const W     = canvas.offsetWidth;
    const H     = canvas.offsetHeight;
    if (!W || !H) return;
    canvas.width  = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const smp   = drive.samples;
    const t0    = smp[0].t, tEnd = smp[smp.length-1].t;
    const tSpan = tEnd - t0 || 1;

    // Y: center = zero, positive la = accel (upward), negative la = brake (downward)
    const allAbs  = smp.flatMap(s => [Math.abs(s.la || 0), Math.abs(s.ra || 0)]);
    const maxForce = Math.max(1.2, ...allAbs);
    const tx = t  => ((t - t0) / tSpan) * W;
    const ty = v  => H * 0.5 * (1 - v / maxForce);
    const zero = ty(0);

    ctx.clearRect(0, 0, W, H);

    // Subtle zone backgrounds
    ctx.fillStyle = 'rgba(232,184,58,.05)';
    ctx.fillRect(0, 0, W, zero);            // upper = accel zone
    ctx.fillStyle = 'rgba(224,59,47,.05)';
    ctx.fillRect(0, zero, W, H - zero);    // lower = brake zone

    // Zero line
    ctx.strokeStyle = 'rgba(242,241,238,.18)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, zero); ctx.lineTo(W, zero); ctx.stroke();

    // ── Accel fill (la > 0, plots above center) ───────────────────────────
    ctx.beginPath();
    ctx.moveTo(tx(smp[0].t), zero);
    smp.forEach(s => ctx.lineTo(tx(s.t), (s.la||0) > 0.05 ? ty(s.la) : zero));
    ctx.lineTo(tx(smp[smp.length-1].t), zero);
    ctx.closePath();
    const aGrad = ctx.createLinearGradient(0, 0, 0, zero);
    aGrad.addColorStop(0, 'rgba(232,184,58,.6)');
    aGrad.addColorStop(1, 'rgba(232,184,58,.08)');
    ctx.fillStyle = aGrad;
    ctx.fill();

    // ── Brake fill (la < 0, plots below center) ───────────────────────────
    ctx.beginPath();
    ctx.moveTo(tx(smp[0].t), zero);
    smp.forEach(s => ctx.lineTo(tx(s.t), (s.la||0) < -0.05 ? ty(s.la) : zero));
    ctx.lineTo(tx(smp[smp.length-1].t), zero);
    ctx.closePath();
    const bGrad = ctx.createLinearGradient(0, zero, 0, H);
    bGrad.addColorStop(0, 'rgba(224,59,47,.08)');
    bGrad.addColorStop(1, 'rgba(224,59,47,.6)');
    ctx.fillStyle = bGrad;
    ctx.fill();

    // ── La main line ──────────────────────────────────────────────────────
    ctx.beginPath();
    smp.forEach((s, i) => {
      const x = tx(s.t), y = ty(s.la || 0);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'rgba(242,241,238,.4)';
    ctx.lineWidth   = 1.5;
    ctx.lineJoin    = 'round';
    ctx.stroke();

    // ── Ra line (lateral / turning — gold) ───────────────────────────────
    ctx.beginPath();
    smp.forEach((s, i) => {
      const x = tx(s.t), y = ty(s.ra || 0);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'rgba(255,178,61,.55)';
    ctx.lineWidth   = 1;
    ctx.lineJoin    = 'round';
    ctx.stroke();

    // Event tick marks: tier 2+ hairlines, tier 4 taller + fully opaque
    drive.events.forEach(e => {
      if ((e.tier || 2) < 2 || e.type === 'shift') return;
      const isExtreme = (e.tier || 2) >= 4;
      const x       = tx(e.t);
      const opacity = isExtreme ? 1.0 : 0.6;
      const tickH   = isExtreme ? H * 0.30 : H * 0.18;
      const color   = e.type === 'brake' ? `rgba(224,59,47,${opacity})` : e.type === 'accel' ? `rgba(232,184,58,${opacity})` : `rgba(90,180,240,${opacity})`;
      ctx.strokeStyle = color;
      ctx.lineWidth   = isExtreme ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, tickH); ctx.stroke();
    });
    ctx.lineWidth = 1;
  });
}

// -------------------------------------------------------------------------
// Brake event deceleration profile panel + sparkline
// -------------------------------------------------------------------------
export function showBrakeProfile(e, drive){
  const existing = document.getElementById('brake-detail-panel');
  if (existing) existing.remove();

  const PRE_MS  = 4000;
  const POST_MS = 6000;
  const slice = drive.samples.filter(s => s.t >= e.t - PRE_MS && s.t <= e.t + POST_MS);
  if (slice.length < 2) return;

  const laVals  = slice.map(s => s.la || 0);
  const minLa   = Math.min(-0.3, ...laVals);
  const maxLa   = Math.max( 0.3, ...laVals);
  const peakLa  = Math.min(...laVals);
  const peakG   = (Math.abs(peakLa) / 9.81).toFixed(2);
  const peakMs2 = Math.abs(peakLa).toFixed(1);

  const brakePts = slice.filter(s => (s.la || 0) < -0.3);
  const dur = brakePts.length >= 2
    ? ((brakePts[brakePts.length-1].t - brakePts[0].t) / 1000).toFixed(1)
    : brakePts.length === 1 ? '<1' : '—';

  const qualLabel = peakG >= 0.4 ? 'Hard' : peakG >= 0.2 ? 'Moderate' : 'Light';
  const qualColor = peakG >= 0.4 ? 'var(--danger)' : peakG >= 0.2 ? 'var(--warn)' : 'var(--good)';

  const panel = document.createElement('div');
  panel.id = 'brake-detail-panel';
  panel.className = 'brake-detail-panel';
  panel.innerHTML = `
    <div class="bdp-header">
      <span class="bdp-title" style="color:${qualColor}">${qualLabel} brake</span>
      <span class="bdp-meta">${e.speedMph} mph entry · tier ${e.tier || 2}</span>
      <button class="bdp-close" aria-label="Close">×</button>
    </div>
    <canvas class="brake-spark" id="brake-spark"></canvas>
    <div class="bdp-stats">
      <div class="bdp-stat">
        <div class="bdp-stat-v" style="color:${qualColor}">${peakG}<span class="bdp-stat-u">G</span></div>
        <div class="bdp-stat-l">Peak G</div>
      </div>
      <div class="bdp-stat">
        <div class="bdp-stat-v">${peakMs2}<span class="bdp-stat-u">m/s²</span></div>
        <div class="bdp-stat-l">Peak force</div>
      </div>
      <div class="bdp-stat">
        <div class="bdp-stat-v">${dur}<span class="bdp-stat-u">s</span></div>
        <div class="bdp-stat-l">Duration</div>
      </div>
      <div class="bdp-stat">
        <div class="bdp-stat-v">${e.speedMph}<span class="bdp-stat-u">mph</span></div>
        <div class="bdp-stat-l">Entry</div>
      </div>
    </div>`;

  const mapBlock = document.querySelector('.review-map-block');
  if (!mapBlock) return;
  mapBlock.appendChild(panel);
  panel.querySelector('.bdp-close').onclick = () => panel.remove();

  requestAnimationFrame(() =>
    drawBrakeSparkline(document.getElementById('brake-spark'), slice, e.t, minLa, maxLa)
  );
}

function drawBrakeSparkline(canvas, slice, eventT, minLa, maxLa){
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const W   = canvas.offsetWidth;
  const H   = canvas.offsetHeight;
  if (!W || !H) return;
  canvas.width  = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const t0    = slice[0].t;
  const tSpan = (slice[slice.length-1].t - t0) || 1;
  const laRange = maxLa - minLa || 1;

  const tx = t  => ((t - t0) / tSpan) * W;
  const ty = la => H * (maxLa - la) / laRange;
  const zero = ty(0);

  // Zero baseline
  ctx.strokeStyle = 'rgba(242,241,238,.14)';
  ctx.lineWidth   = 1;
  ctx.beginPath(); ctx.moveTo(0, zero); ctx.lineTo(W, zero); ctx.stroke();

  // Event timestamp dashed line
  const ex = tx(eventT);
  if (ex >= 0 && ex <= W){
    ctx.strokeStyle = 'rgba(224,59,47,.45)';
    ctx.lineWidth   = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(ex, 0); ctx.lineTo(ex, H); ctx.stroke();
    ctx.setLineDash([]);
  }

  const pts = slice.map(s => ({ x: tx(s.t), y: ty(s.la || 0) }));

  // Filled area under the curve
  ctx.beginPath();
  ctx.moveTo(pts[0].x, zero);
  pts.forEach(p => ctx.lineTo(p.x, p.y));
  ctx.lineTo(pts[pts.length-1].x, zero);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(224,59,47,.48)');
  grad.addColorStop(1, 'rgba(224,59,47,.04)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Stroke line
  ctx.beginPath();
  pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
  ctx.strokeStyle = '#E03B2F';
  ctx.lineWidth   = 2.5;
  ctx.lineJoin    = 'round';
  ctx.lineCap     = 'round';
  ctx.stroke();

  // Peak G label
  const peakPt = pts.reduce((a, b) => b.y > a.y ? b : a); // highest y = most negative la
  ctx.fillStyle = 'rgba(224,59,47,.9)';
  ctx.font      = `bold ${9 * dpr / dpr}px var(--sans)`;
  ctx.textAlign = 'center';
  ctx.fillText(`${(Math.abs(Math.min(...slice.map(s=>s.la||0)))/9.81).toFixed(2)}G`, clamp(peakPt.x, 18, W-18), Math.max(10, peakPt.y - 6));
}

export function enterMapFilter(type){
  if (!mapInstance) return;
  const mapBlock = document.querySelector('.review-map-block');
  const btn = document.getElementById('btn-map-expand');
  if (mapBlock && !mapBlock.classList.contains('map-full')){
    mapBlock.classList.add('map-full');
    if (btn){ btn.textContent = '×'; btn.setAttribute('aria-label', 'Close map'); }
    setTimeout(() => mapInstance.invalidateSize(), 100);
  }
  ['brake','accel','turn','stop'].forEach(t => {
    reviewEventMarkers[t].forEach(m => {
      if (t === type){ if (!mapInstance.hasLayer(m)) m.addTo(mapInstance); }
      else           { if (mapInstance.hasLayer(m))  mapInstance.removeLayer(m); }
    });
  });
  const pts = reviewEventMarkers[type].map(m => m.getLatLng());
  if (pts.length) mapInstance.fitBounds(L.latLngBounds(pts), { padding:[60,60] });
  const badge = document.getElementById('map-filter-badge');
  const labelEl = document.getElementById('map-filter-label');
  if (badge && labelEl){
    const labels = { brake:'BRAKES', accel:'ACCELS', turn:'TURNS', stop:'FULL STOPS' };
    labelEl.textContent = labels[type] || type.toUpperCase();
    badge.classList.add('visible');
  }
}

export function clearMapFilter(){
  if (!mapInstance) return;
  ['brake','accel','turn','stop'].forEach(t => {
    reviewEventMarkers[t].forEach(m => { if (!mapInstance.hasLayer(m)) m.addTo(mapInstance); });
  });
  const badge = document.getElementById('map-filter-badge');
  if (badge) badge.classList.remove('visible');
  if (reviewDrive && reviewDrive.samples.length){
    const bounds = L.latLngBounds(reviewDrive.samples.map(s => [s.lat, s.lon]));
    mapInstance.fitBounds(bounds, { padding:[40,40] });
  }
}

export function buildExportData(drive, analysis) {
  return {
    meta: {
      exportedAt:    Date.now(),
      appVersion:    APP_VERSION,
      score:         drive.score,
      distanceMiles: parseFloat(metersToMiles(drive.distanceMeters || 0).toFixed(2)),
      durationSecs:  Math.round((drive.durationMs || 0) / 1000),
      startTime:     drive.startTime,
    },
    dims:    analysis ? analysis.dims : null,
    // Present only when the car was connected; readers use its presence to
    // decide whether to render an OBD section at all.
    obd:     drive.obd || null,
    events:  drive.events || [],
    // Persisted samples use abbreviated keys (la/ra/h, thr/rpm/g/os/…) —
    // buildDriveFromState in drive.js trims them to keep localStorage under
    // quota. Read those first and fall back to the long names so both a
    // freshly-built drive and a round-tripped-from-storage one export populated,
    // self-describing numbers rather than undefined.
    samples: (drive.samples || []).map(s => {
      const out = {
        t:             s.t,
        lat:           s.lat,
        lon:           s.lon,
        speed:         s.speed,
        heading:       s.heading ?? null,
        longAccel:     s.longAccel     ?? s.la ?? null,
        latAccel:      s.latAccel      ?? s.ra ?? null,
        jerk:          s.jerk          ?? null,
        harshness:     s.harshness     ?? s.h  ?? null,
        roadRoughness: s.roadRoughness ?? null,
      };
      const throttle = s.throttle ?? s.thr;
      const obdSpeed = s.obdSpeed ?? s.os;
      const gear     = s.gear ?? s.g;
      const load     = s.load ?? s.ld;
      if (throttle               != null) out.throttle    = throttle;
      if (s.rpm                  != null) out.rpm         = s.rpm;
      if (load                   != null) out.engineLoad  = load;
      if (gear                   != null) out.gear        = gear;
      if (obdSpeed               != null) out.obdSpeedMps = obdSpeed;
      if ((s.horsepower ?? s.hp) != null) out.horsepower  = s.horsepower ?? s.hp;
      if ((s.torqueNm   ?? s.nm) != null) out.torqueNm    = s.torqueNm   ?? s.nm;
      // Slower channels — same abbreviated-first, long-name-fallback pattern.
      if ((s.coolant    ?? s.ct)  != null) out.coolantC     = s.coolant    ?? s.ct;
      if ((s.intakeTemp ?? s.it)  != null) out.intakeTempC  = s.intakeTemp ?? s.it;
      if ((s.map        ?? s.map) != null) out.mapKpa       = s.map;
      if ((s.timingAdv  ?? s.ta)  != null) out.timingAdvDeg = s.timingAdv  ?? s.ta;
      if ((s.maf        ?? s.maf) != null) out.mafGs        = s.maf;
      if ((s.fuelLevel  ?? s.fl)  != null) out.fuelLevelPct = s.fuelLevel  ?? s.fl;
      if ((s.voltage    ?? s.v)   != null) out.voltageV     = s.voltage    ?? s.v;
      return out;
    }),
  };
}

export async function exportDrive(drive, analysis) {
  const data  = buildExportData(drive, analysis);
  const when  = new Date(drive.startTime);
  const pad   = n => String(n).padStart(2, '0');
  const fname = `smoothaf-${when.getFullYear()}-${pad(when.getMonth()+1)}-${pad(when.getDate())}-${pad(when.getHours())}-${pad(when.getMinutes())}.json`;
  const json  = JSON.stringify(data, null, 2);
  const blob  = new Blob([json], { type: 'application/json' });
  const file  = new File([blob], fname, { type: 'application/json' });

  // iOS — and installed PWAs in general — silently ignore the <a download>
  // attribute, so the old anchor-click did nothing on the phone (which is where
  // this app lives). Prefer the native share sheet, which on iOS offers "Save to
  // Files" and AirDrop; fall back to the anchor download for desktop browsers
  // that don't implement file sharing.
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fname });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return; // user dismissed the sheet — not an error
      // any other failure: fall through to the anchor download below
    }
  }

  const url = URL.createObjectURL(blob);
  const a   = document.createElement('a');
  a.href    = url;
  a.download = fname;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  showToast('Drive JSON exported');
}

export { mapInstance };

export function fitRouteToMap(){
  if (!mapInstance || !reviewDrive || !reviewDrive.samples || reviewDrive.samples.length < 2) return;
  mapInstance.invalidateSize();
  const bounds = L.latLngBounds(reviewDrive.samples.map(s => [s.lat, s.lon]));
  mapInstance.fitBounds(bounds, { padding: [48, 48] });
}
