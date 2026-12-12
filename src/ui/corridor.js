import { escapeHtml } from '../utils/dom.js';
import { loadCorridors } from '../services/storage.js';
import { showScreen } from './router.js';
import { metersToMiles } from '../utils/math.js';
import { tripsHtml, wireTrips } from './ghost.js';

export function renderCorridorsList(){
  showScreen('corridors');
  const body = document.getElementById('corridors-list-body');
  if (!body) return;

  const all = loadCorridors();
  const roads = '<div class="gh-label">Roads you drive</div>';
  if (!all.length){
    body.innerHTML = `${tripsHtml()}${roads}
      <div class="cor-empty">
        <div class="cor-empty-icon">⊙</div>
        <div class="cor-empty-title">No roads yet</div>
        <div class="cor-empty-sub">Roads you drive show up here on their own, with how you do on each.</div>
      </div>`;
    wireTrips(body);
    return;
  }

  const sorted = [...all].sort((a, b) => {
    const lastA = Math.max(...a.drives.map(d => d.drivenAt));
    const lastB = Math.max(...b.drives.map(d => d.drivenAt));
    return lastB - lastA;
  });

  body.innerHTML = tripsHtml() + roads + sorted.map(c => {
    const avg  = Math.round(c.drives.reduce((s, d) => s + d.score, 0) / c.drives.length);
    return `
      <div class="cor-card" data-id="${escapeHtml(c.corridorId)}">
        <div class="cor-card-left">
          <div class="cor-card-name">${escapeHtml(c.name)}</div>
          <div class="cor-card-meta">${escapeHtml(c.city)} · ${c.drives.length} drive${c.drives.length !== 1 ? 's' : ''}</div>
        </div>
        <div class="cor-card-right">
          <div class="cor-card-score">${avg}</div>
          <div class="cor-card-lbl">avg</div>
        </div>
      </div>`;
  }).join('');

  wireTrips(body);
  body.querySelectorAll('.cor-card[data-id]').forEach(card => {
    card.addEventListener('click', () => renderCorridor(card.dataset.id));
  });
}

export function renderCorridor(corridorId){
  const all      = loadCorridors();
  const corridor = all.find(c => c.corridorId === corridorId);
  if (!corridor){ showScreen('home'); return; }

  showScreen('corridor');

  const nameEl = document.getElementById('corridor-road-name');
  const cityEl = document.getElementById('corridor-city');
  if (nameEl) nameEl.textContent = corridor.name;
  if (cityEl) cityEl.textContent = corridor.city;

  const drives    = corridor.drives;
  const avgScore  = Math.round(drives.reduce((s, d) => s + d.score, 0) / drives.length);
  const bestScore = Math.max(...drives.map(d => d.score));

  const drivesEl = document.getElementById('corridor-drives');
  const avgEl    = document.getElementById('corridor-avg');
  const bestEl   = document.getElementById('corridor-best');
  if (drivesEl) drivesEl.textContent = drives.length;
  if (avgEl)    avgEl.textContent    = avgScore;
  if (bestEl)   bestEl.textContent   = bestScore;

  // Sparkline (last 7 drives, oldest first)
  const recent    = drives.slice(-7);
  const sparkLine = document.getElementById('corridor-sparkline-line');
  const sparkDots = document.getElementById('corridor-sparkline-dots');
  const trendEl   = document.getElementById('corridor-trend');

  if (sparkLine) sparkLine.setAttribute('points', '');
  if (sparkDots) sparkDots.innerHTML = '';

  if (recent.length > 1){
    const vals = recent.map(d => d.score);
    const min  = Math.min(...vals), max = Math.max(...vals);
    const rng  = max - min || 1;
    const coords = vals.map((v, i) => ({
      x: Math.round(i / (vals.length - 1) * 342),
      y: Math.round(44 - ((v - min) / rng) * 36),
    }));
    if (sparkLine) sparkLine.setAttribute('points', coords.map(c => `${c.x},${c.y}`).join(' '));
    if (sparkDots){
      coords.forEach((c, i) => {
        const isLast = i === coords.length - 1;
        const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        dot.setAttribute('cx', c.x); dot.setAttribute('cy', c.y);
        dot.setAttribute('r', isLast ? '4' : '3');
        dot.setAttribute('fill', isLast ? '#FF6A3D' : 'rgba(242,241,238,0.5)');
        sparkDots.appendChild(dot);
      });
    }
    if (trendEl){
      const mid   = Math.floor(vals.length / 2);
      const early = vals.slice(0, mid).reduce((s, v) => s + v, 0) / mid;
      const late  = vals.slice(mid).reduce((s, v) => s + v, 0) / (vals.length - mid);
      const delta = Math.round(late - early);
      trendEl.textContent = Math.abs(delta) < 5
        ? `Holding steady at ${vals[vals.length - 1]}`
        : `${delta > 0 ? '↑' : '↓'} ${delta > 0 ? '+' : ''}${delta} pts`;
      trendEl.style.color = delta >= 5 ? 'rgba(63,196,106,.9)' : delta <= -5 ? 'rgba(224,59,47,.8)' : 'rgba(242,241,238,.4)';
    }
  }

  // Drive history list (newest first)
  const listEl = document.getElementById('corridor-drives-list');
  if (listEl){
    listEl.innerHTML = [...drives].reverse().map(d => {
      const when = new Date(d.drivenAt);
      const mi   = metersToMiles(d.distanceMeters).toFixed(1);
      return `
        <div class="corridor-drive-row">
          <div class="corridor-drive-score">${d.score}</div>
          <div class="corridor-drive-meta">
            <div class="corridor-drive-date">${when.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</div>
            <div class="corridor-drive-dist">${mi} mi</div>
          </div>
        </div>`;
    }).join('');
  }
}
