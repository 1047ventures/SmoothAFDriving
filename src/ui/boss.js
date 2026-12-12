// The boss: its card on Rewards, and its page. Finding and grading live in
// services/bosses.js. Nothing here opens while a drive is recording.
import { state } from '../state.js';
import { escapeHtml } from '../utils/dom.js';
import { baseTiles } from '../utils/maptiles.js';
import { loadDrives } from '../services/storage.js';
import { settleBosses, nameBoss, enoughHistory } from '../services/bosses.js';
import { compass } from '../services/track.js';
import { openSheet } from './rewardsSheet.js';
import { BOSS_PASSES, BOSS_MIN_DRIVES, BOSS_MIN_HISTORY, BOSS_BONUS } from '../constants.js';

const bossName = b => escapeHtml(b.name || 'Your repeat spot');

export function renderBossCard(st){
  const el = document.getElementById('rw-boss');
  if (!el) return;
  const b = st.active;
  if (!b){
    const beaten = st.beaten.length;
    const [head, sub] = !enoughHistory(st)
      ? ['No boss yet', `A boss is a spot that keeps making you brake hard. Takes about ${BOSS_MIN_HISTORY} drives to spot one, and you’ve got ${st.seen.length}.`]
      : ['No boss right now', `A boss is a spot that’s made you brake hard on ${BOSS_MIN_DRIVES} separate drives. You don’t have one. Damn good sign.`];
    el.innerHTML = `<div class="rw-boss rw-boss--none"><div class="rw-boss-t">${head}</div><div class="rw-boss-s">${sub}${beaten ? ` Beaten so far: ${beaten}.` : ''}</div></div>`;
    return;
  }
  el.innerHTML = `<button class="rw-boss" id="rw-boss-open">
    <span class="rw-boss-t">${bossName(b)}</span>
    <span class="rw-boss-s">You’ve braked hard here on ${b.drives} drives. Get through without needing to, ${BOSS_PASSES} times, and it’s beaten.</span>
    <span class="rw-boss-pips" role="img" aria-label="${b.passes.length} of ${BOSS_PASSES} clean passes">${
      Array.from({ length: BOSS_PASSES }, (_, i) => `<i class="${i < b.passes.length ? 'on' : ''}"></i>`).join('')}</span>
    <span class="rw-boss-more"><span>${b.passes.length} of ${BOSS_PASSES} clean</span><span>See the spot ›</span></span>
  </button>`;
  document.getElementById('rw-boss-open').onclick = openBoss;
  if (!b.name) nameBoss().then(n => { if (n) renderBossCard(settleBosses(loadDrives())); });
}

let map = null;
export function openBoss(){
  if (map){ map.remove(); map = null; }
  const st = settleBosses(loadDrives()), b = st.active;
  if (state.recording){
    openSheet('Boss', '<p class="rw-l-lock">Locked while you’re driving. Eyes up. This’ll be here when you park.</p>');
    return;
  }
  if (!b){
    const last = st.beaten[st.beaten.length - 1];
    openSheet('Boss', last
      ? `<span class="rw-l-chip rw-l-chip--gold">Boss beaten</span><h2 class="rw-l-title">${bossName(last)}</h2>
         <p class="rw-l-sub">${BOSS_PASSES} clean drives through a spot that used to catch you out. Nicely done.</p>
         <div class="rw-l-card"><div class="rw-l-row"><span>Boss points</span><span class="rw-l-num">+${last.bonus}</span></div></div>
         <p class="rw-l-fine">If another spot keeps catching you out, it’ll turn up as your next boss.</p>`
      : '<h2 class="rw-l-title">No boss right now</h2>');
    return;
  }
  const n = b.passes.length;
  openSheet('Boss', `
    <h2 class="rw-l-title">${bossName(b)}</h2>
    <p class="rw-l-sub">Heading ${compass(b.h)}. You’ve braked hard here on ${b.drives} separate drives.</p>
    <div class="rw-l-map" id="rw-boss-map" role="img" aria-label="Map of the boss spot"></div>
    <div class="rw-l-track">${Array.from({ length: BOSS_PASSES }, (_, i) =>
      `<div class="rw-l-step ${i < n ? 'is-pass' : i === n ? 'is-now' : ''}"><span class="rw-l-step-l">Pass ${i + 1}</span><span class="rw-l-step-v">${i < n ? 'Clean' : i === n ? 'Next' : '—'}</span></div>`).join('')}</div>
    <div class="rw-l-card"><div class="rw-l-card-h">How to beat it</div>
      <p class="rw-l-sub">Drive your normal trips and lift early on the way in. Go through this way with no hard brake on ${BOSS_PASSES} separate drives and it’s beaten. +${BOSS_BONUS} points.</p>
      <p class="rw-l-sub rw-boss-safe"><b>Need to brake? Brake.</b> A hard stop here costs you nothing, not even a pass you’ve already got.</p></div>
    <p class="rw-l-fine">Other drivers never see this spot. Your 0–100 drive score isn’t affected.</p>`);
  drawMap(b);
  if (!b.name) nameBoss().then(name => { const t = document.querySelector('#rw-lesson .rw-l-title'); if (name && t) t.textContent = name; });
}

function drawMap(b){
  const el = document.getElementById('rw-boss-map');
  if (!el || typeof L === 'undefined') return;
  map = L.map(el, { zoomControl: false, attributionControl: true, dragging: false, touchZoom: false,
    scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false });
  map.setView([b.lat, b.lon], 16);
  baseTiles().addTo(map);
  L.marker([b.lat, b.lon], { interactive: false, icon: L.divIcon({ className: 'rw-boss-pin', iconSize: [44, 44],
    html: `<svg viewBox="0 0 44 44" style="transform:rotate(${Math.round(b.h)}deg)"><circle cx="22" cy="22" r="20" fill="#FF6A3D" opacity=".28"/><path d="M22 7 L33 33 L22 27 L11 33 Z" fill="#FF6A3D" stroke="#0B0B0C" stroke-width="2"/></svg>` }) }).addTo(map);
  setTimeout(() => map?.invalidateSize(), 50);
}
