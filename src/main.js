import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
window.L = L;   // the map code uses the global
import { APP_VERSION, INSTALL_URL } from './constants.js';
import { migrateLifetimeScore, getDeviceId } from './services/storage.js';
import { checkRecoveredDrive, rescoreStoredDrives } from './services/drive.js';
import { stampMissingPoints } from './services/points.js';
import { stampWear } from './services/carWear.js';
import { activeVehicleId } from './services/carCare.js';
import { backfillTypicalTraffic } from './services/trafficBackfill.js';
import { loadDrives, saveDrives } from './services/storage.js';
import { syncPendingDrives } from './services/supabase.js';
import { renderDriveList } from './ui/home.js';
import { renderCarDisplay, renderRecAvatar, saveRecPhoto, showGarageSheet, hideGarageSheet, processCarPhoto, wireGarageButtons } from './ui/garage.js';
import { renderCorridorsList } from './ui/corridor.js';
import { showScreen } from './ui/router.js';
import { confirmEndDrive } from './ui/confirmEnd.js';
import { wireStartButton, stopRecording, startSimulatedDrive, currentSpeedMps } from './ui/record.js';
import { renderRewards } from './ui/rewards.js';
import { sheetOpen, closeSheet } from './ui/rewardsSheet.js';
import { openLeaderboard, openSignupModal } from './ui/leaderboard.js';
import { openCrew, refreshCrew } from './ui/crew.js';
import { enterMapFilter, clearMapFilter, renderReview, fitRouteToMap, reviewDrive, reviewAnalysis } from './ui/review.js';
import { shareCurrentDrive } from './ui/share.js';
import { wireDestination } from './ui/destination.js';
import { state } from './state.js';
import { syncUserProfile } from './services/supabase.js';
import { initAuthUI } from './ui/auth.js';
import { refreshIfNeeded, isSignedIn } from './services/auth.js';
import { uploadPendingRaw } from './services/sensors/rawCapture.js';
import { restoreDrivesForUser } from './services/drive.js';
import { Capacitor } from '@capacitor/core';
import { wireObdPanel } from './ui/obd.js';
import { showPendingCarPrompt } from './ui/carPrompt.js';
import { wireMusic } from './ui/music.js';
import { showIntroIfNeeded } from './ui/intro.js';
import { openTrends, wireTrends } from './ui/trends.js';

// Export key init functions for DOMContentLoaded (wired below)
export { migrateLifetimeScore, renderDriveList, renderCarDisplay };

// One failing init step must never leave the app dead (UI rendered but nothing
// wired). Run each risky step in isolation and log rather than throw — the
// button wiring below always gets to run.
function safeInit(label, fn){
  try { fn(); } catch (err){ console.error(`[init] ${label} failed:`, err); }
}

function boot(){
  safeInit('adSplash', () => {
  // Show ad landing splash for first-time visitors arriving from ads
  const urlParams = new URLSearchParams(location.search);
  const utmSource = urlParams.get('utm_source');
  const isFirstVisit = !localStorage.getItem('smoothaf_visited');
  if (utmSource && isFirstVisit) {
    const splash = document.getElementById('ad-splash');
    if (splash) {
      splash.classList.remove('hidden');
      // Show iOS install hint on Safari (not already installed as PWA)
      const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const isStandalone = ('standalone' in navigator && navigator.standalone) || window.matchMedia('(display-mode: standalone)').matches;
      if (isIOS && !isStandalone) {
        document.getElementById('ad-splash-install')?.style.setProperty('display', 'block');
      }
      const dismiss = () => {
        splash.classList.add('hidden');
        localStorage.setItem('smoothaf_visited', '1');
      };
      document.getElementById('ad-splash-cta')?.addEventListener('click', dismiss);
      document.getElementById('ad-splash-skip')?.addEventListener('click', dismiss);
    }
  } else {
    localStorage.setItem('smoothaf_visited', '1');
  }
  });

  safeInit('initAuthUI',           () => initAuthUI());
  // Silent catch-up for an already-signed-in driver: refresh the token, then
  // pull down anything recorded on another device since the last launch.
  safeInit('resumeSession',        () => {
    refreshIfNeeded().then(() => {
      if (!isSignedIn()) return;
      uploadPendingRaw();   // raw motion from a drive that never got to upload
      return restoreDrivesForUser().then(r => { if (r?.added > 0) renderDriveList(); });
    }).catch(() => {});
  });
  // Rescore stored drives under the current engine BEFORE the lifetime migration,
  // so lifetime averages the new scores. One-time (gated by RESCORE_VERSION).
  safeInit('rescoreStoredDrives',  () => { const r = rescoreStoredDrives(); if (r) console.log(`[rescore] ${r.rescored} drives, ${r.changed} changed, avg ${r.avgDelta > 0 ? '+' : ''}${r.avgDelta}`); });
  // One parse + one save for both one-time stamps: points, and the car-wear tally.
  safeInit('stampMissingPoints',   () => { const all = loadDrives(); const a = stampMissingPoints(all); const b = stampWear(all, activeVehicleId()); if (a || b) saveDrives(all); });
  safeInit('migrateLifetimeScore', () => migrateLifetimeScore());
  // Older drives get typical traffic for their weekday + time (background, a batch per launch).
  safeInit('backfillTypicalTraffic', () => { backfillTypicalTraffic().then(r => { if (r?.estimated){ console.log(`[traffic] ${r.estimated} drives estimated, ${r.changed} changed, avg ${r.avgDelta}`); renderDriveList(); } }).catch(() => {}); });
  safeInit('checkRecoveredDrive',  () => checkRecoveredDrive({ onListUpdate: renderDriveList }));
  safeInit('renderDriveList',      () => renderDriveList());
  safeInit('syncPendingDrives',    () => syncPendingDrives());
  safeInit('syncUserProfile',      () => syncUserProfile());
  safeInit('renderCarDisplay',     () => renderCarDisplay());
  const verEl = document.querySelector('#app-version');
  if (verEl) {
    verEl.textContent = APP_VERSION;
    // Dev tool: tap the version tag to copy this device's ID. That ID is the key
    // that lets a dev pull this device's full drives (samples + events) straight
    // from Supabase via get_device_drives — no more exporting a JSON and sharing
    // it by hand. The ID is an unguessable per-device UUID that appears nowhere
    // else in the UI, so surfacing it here is harmless.
  }

  // Re-acquire wake lock whenever app returns to foreground during a drive
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.recording && 'wakeLock' in navigator){
      navigator.wakeLock.request('screen')
        .then(wl => { state.wakeLock = wl; })
        .catch(() => {});
    }
  });

  wireStartButton('#btn-start');
  wireStartButton('#btn-new-drive');
  wireDestination();

  // End Drive is guarded while the car is moving — see ui/confirmEnd.js. Parked,
  // which is how a drive normally ends, it stays a single tap.
  document.querySelector('#btn-stop')?.addEventListener('click', () => {
    confirmEndDrive(currentSpeedMps(), () => stopRecording());
  });

  document.querySelector('#btn-back')?.addEventListener('click', () => {
    const mapBlock = document.querySelector('.review-map-block');
    if (mapBlock && mapBlock.classList.contains('map-full')) {
      mapBlock.classList.remove('map-full');
      clearMapFilter();
      const expandBtn = document.getElementById('btn-map-expand');
      if (expandBtn) { expandBtn.textContent = '⤢'; expandBtn.setAttribute('aria-label', 'Expand map'); }
      // mapInstance invalidation handled in review.js
      return;
    }
    showScreen('home');
    renderDriveList();
  });

  document.getElementById('btn-map-expand')?.addEventListener('click', () => {
    const mapBlock = document.querySelector('.review-map-block');
    const btn = document.getElementById('btn-map-expand');
    const isFull = mapBlock.classList.toggle('map-full');
    btn.textContent = isFull ? '×' : '⤢';
    btn.setAttribute('aria-label', isFull ? 'Close map' : 'Expand map');
    if (!isFull) { clearMapFilter(); return; }
    // Expanding: give CSS transition a frame then refit the full route
    setTimeout(fitRouteToMap, 120);
  });

  document.getElementById('map-filter-clear')?.addEventListener('click', clearMapFilter);

  document.querySelectorAll('.event-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const type = chip.classList.contains('brake') ? 'brake'
                 : chip.classList.contains('accel') ? 'accel'
                 : chip.classList.contains('stop')  ? 'stop' : 'turn';
      enterMapFilter(type);
    });
  });

  // Recording screen background upload
  document.getElementById('rec-photo-input')?.addEventListener('change', e => {
    if (e.target.files[0]) saveRecPhoto(e.target.files[0]);
  });
  document.getElementById('btn-go-home')?.addEventListener('click', () => {
    showScreen('home');
    renderDriveList();
  });

  // Corridors list
  document.getElementById('btn-corridors')?.addEventListener('click', () => renderCorridorsList());

  // Leaderboard
  document.getElementById('btn-crew')?.addEventListener('click', openCrew);
  document.getElementById('btn-crew-back')?.addEventListener('click', () => { showScreen('home'); renderDriveList(); });
  window.addEventListener('smoothaf:auth', refreshCrew);
  document.getElementById('btn-leaderboard')?.addEventListener('click', () => openLeaderboard('overall'));
  document.getElementById('btn-lb-back')?.addEventListener('click', () => { showScreen('home'); renderDriveList(); });
  document.getElementById('btn-set-driver-name')?.addEventListener('click', () => openSignupModal(() => openLeaderboard()));
  document.getElementById('btn-join-lb')?.addEventListener('click', () => openSignupModal(() => openLeaderboard()));

  // Car Health: a fresh trouble-code read redraws the Garage card on Home.
  window.addEventListener('smoothaf:carhealth', () => renderDriveList());
  // A car identified by VIN waits for the driver's yes/no on Home (never mid-drive).
  window.addEventListener('smoothaf:carpending', () => showPendingCarPrompt());

  // Rewards
  document.getElementById('btn-rewards')?.addEventListener('click', () => { renderRewards(); showScreen('rewards'); });
  document.getElementById('btn-rw-back')?.addEventListener('click', () => { showScreen('home'); renderDriveList(); });
  document.getElementById('btn-rw-explore')?.addEventListener('click', () => {
    if (navigator.share) navigator.share({ title: 'Smooth AF', text: 'Check out Smooth AF — the driving score app!', url: INSTALL_URL }).catch(() => {});
  });

  // Share drive button
  document.getElementById('btn-share-drive')?.addEventListener('click', () => {
    shareCurrentDrive(reviewDrive, reviewAnalysis);
  });

  // Lifetime analysis sheet
  document.getElementById('lifetime-close')?.addEventListener('click', () => {
    document.getElementById('lifetime-sheet')?.classList.add('hidden');
  });

  // Corridors list back
  document.getElementById('btn-corridors-back')?.addEventListener('click', () => { showScreen('home'); renderDriveList(); });

  // Ghost back
  document.getElementById('btn-ghost-back')?.addEventListener('click', () => renderCorridorsList());

  // Corridor detail back
  document.getElementById('btn-corridor-back')?.addEventListener('click', () => renderCorridorsList());

  // Garage sheet
  wireGarageButtons();
  wireObdPanel();
  wireMusic();
  wireTrends();
  // The home sparkline is the doorway into the full Trends screen.
  document.querySelector('.home-sparkline')?.addEventListener('click', openTrends);

  // Swipe from left edge to go back
  let swipeStartX = 0, swipeStartY = 0;
  document.addEventListener('touchstart', e => {
    swipeStartX = e.touches[0].clientX;
    swipeStartY = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - swipeStartX;
    const dy = Math.abs(e.changedTouches[0].clientY - swipeStartY);
    if (swipeStartX > 30 || dx < 60 || dy > dx * 0.8) return;
    const active = document.querySelector('.screen.active');
    if (!active || active.id === 'screen-home' || active.id === 'screen-record') return;
    // An open lesson or boss page goes back to Rewards, not past it.
    if (active.id === 'screen-rewards' && sheetOpen()){ closeSheet(); return; }
    const backBtnId = {
      'screen-review':      'btn-back',
      'screen-corridors':   'btn-corridors-back',
      'screen-corridor':    'btn-corridor-back',
      'screen-ghost':       'btn-ghost-back',
      'screen-leaderboard': 'btn-lb-back',
      'screen-rewards':     'btn-rw-back',
      'screen-crew':        'btn-crew-back',
      'screen-trends':      'btn-trends-back',
    }[active.id];
    const btn = backBtnId ? document.getElementById(backBtnId) : null;
    if (btn) btn.click();
    else { showScreen('home'); renderDriveList(); }
  }, { passive: true });

  // First-run visual intro — shown once, on top of the ready home screen, so a
  // brand-new driver gets the value + a permission prime before their first
  // drive. No-op for anyone who's seen it. Last so nothing it overlays is still
  // mid-wire.
  // "See a demo drive" on the install page lands here with ?demo=1: straight into the drive, no intro in the way.
  if (new URLSearchParams(location.search).get('demo') === '1' && document.getElementById('btn-demo-drive')){
    history.replaceState(null, '', location.pathname);   // a reload shows Home, not the demo again
    safeInit('demoLink', () => document.getElementById('btn-demo-drive').click());
  } else {
    safeInit('intro', showIntroIfNeeded);
  }

  // Register service worker — web only. Inside a Capacitor WebView the shell is
  // served from the app bundle, and a network-first SW just causes stale-asset
  // and load-order problems, so skip it on native.
  if ('serviceWorker' in navigator && !Capacitor.isNativePlatform()){
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

// Boot now if the DOM is already parsed, otherwise wait. A module script can
// execute after DOMContentLoaded has already fired (seen in the iOS Capacitor
// WebView) — a bare listener would then never run, leaving the UI rendered but
// completely inert: no data, no click handlers.
if (document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
