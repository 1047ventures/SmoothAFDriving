// The Crew screen. Its own door on Home: the public Board is switched off, and a
// crew is private anyway.
import { showScreen } from './router.js';
import { openAuthSheet } from './auth.js';
import { state } from '../state.js';
import { escapeHtml } from '../utils/dom.js';
import { isSignedIn } from '../services/auth.js';
import { loadDriverName, loadDriverFirst } from '../services/storage.js';
import { createCrew, joinCrew, leaveCrew, removeMember, renameMe, loadCrew, mostImproved, prettyCode, crewError, CREW_MAX } from '../services/crew.js';

const $id = id => document.getElementById(id);
const body = () => $id('crew-body');
const on = (id, fn) => $id(id)?.addEventListener('click', fn);
const active = () => $id('screen-crew')?.classList.contains('active');

// Never the email prefix: only a name the driver typed themselves.
const firstName = () => (loadDriverFirst() || loadDriverName()).trim().split(/\s+/)[0].slice(0, 24);

const PRIVACY = `<div class="rw-l-card"><div class="rw-l-card-h">What your crew sees</div>
  <p class="rw-l-sub">Your name, your smooth miles this week, and whether you’re getting smoother. That’s it. Never where you drive, when you drive, or your scores.</p></div>`;

let visit = 0;   // a slow answer from an earlier visit must not redraw a newer one

export async function openCrew(){
  showScreen('crew');
  const v = ++visit;
  if (state.recording){
    body().innerHTML = '<p class="rw-l-lock">Locked while you’re driving. Eyes up. This’ll be here when you park.</p>';
    return;
  }
  if (!isSignedIn()) return drawSignedOut();
  body().innerHTML = '<p class="rw-l-sub rw-l-center">Getting your crew…</p>';
  const out = await loadCrew();
  if (v === visit && active()) draw(out);
}

/** Signed in or out somewhere else: redraw if this screen is the one showing. */
export function refreshCrew(){ if (active()) openCrew(); }

function draw(out){
  if (!out.ok){
    if (out.error === 'signed_out') return drawSignedOut();
    body().innerHTML = `<p class="rw-l-sub">${crewError(out.error)}</p><button class="rw-l-btn" id="crew-retry">Try again</button>`;
    on('crew-retry', openCrew);
    return;
  }
  if (out.crew) drawCrew(out.crew); else drawStart();
}

const pitch = `<h2 class="rw-l-title">Drive with your people</h2>
  <p class="rw-l-sub">Up to ${CREW_MAX} of you, one weekly goal in smooth miles. Invite only.</p>`;

function drawSignedOut(){
  body().innerHTML = `${pitch}<button class="rw-l-btn" id="crew-signin">Sign in to start</button>${PRIVACY}`;
  on('crew-signin', openAuthSheet);
}

function drawStart(){
  body().innerHTML = `${pitch}
    <button class="rw-l-btn" id="crew-new">Start a crew</button>
    <button class="rw-l-btn crew-btn-2" id="crew-have">I have a code</button>${PRIVACY}`;
  on('crew-new', () => drawForm(false));
  on('crew-have', () => drawForm(true));
}

const field = (id, label, value, attrs = '') =>
  `<label class="crew-field"><span>${label}</span><input id="${id}" value="${escapeHtml(value)}" autocomplete="off" ${attrs}></label>`;

function drawForm(joining){
  body().innerHTML = `<h2 class="rw-l-title">${joining ? 'Join a crew' : 'Start a crew'}</h2>
    <form class="crew-form" id="crew-form" novalidate>
      ${joining ? field('crew-code', 'Invite code', '', 'maxlength="16" autocapitalize="characters" autocorrect="off" spellcheck="false" placeholder="ABCDE-12345"')
                : field('crew-name', 'Crew name', '', 'maxlength="24" placeholder="The Glass Cups"')}
      ${field('crew-me', 'What your crew calls you', firstName(), 'maxlength="24" placeholder="Your first name"')}
      <p class="crew-err" id="crew-err" role="alert"></p>
      <button class="rw-l-btn" id="crew-go">${joining ? 'Join' : 'Start it'}</button>
      <button class="crew-link" id="crew-cancel" type="button">Back</button>
    </form>`;
  on('crew-cancel', drawStart);
  submit(async () => {
    const me = $id('crew-me').value.trim();
    if (!me) return { ok: false, error: 'bad_name' };
    return joining ? joinCrew($id('crew-code').value, me) : createCrew($id('crew-name').value, me);
  });
}

// One tap, one request: the button stays off until the answer's back.
function submit(send){
  $id('crew-form').addEventListener('submit', async e => {
    e.preventDefault();
    const go = $id('crew-go'), err = $id('crew-err'), v = visit;
    go.disabled = true; err.textContent = '';
    const out = await send();
    if (v !== visit || !active()) return;
    if (out.ok) return openCrew();
    go.disabled = false;
    err.textContent = crewError(out.error);
  });
}

function drawCrew(c, managing = false){
  const alone = c.members.length === 1, full = c.members.length >= CREW_MAX;
  const hit = c.miles >= c.goal, star = mostImproved(c.members);
  const invite = full ? '' : `<div class="rw-l-card"><div class="rw-l-card-h">${alone ? 'Now get someone in here' : 'Invite code'}</div>
    <div class="crew-code">${escapeHtml(prettyCode(c.code))}</div>
    <p class="rw-l-fine">Anyone with this code can join, so only send it to people you know.</p>
    <button class="rw-l-btn crew-btn-2" id="crew-share">Send the code</button></div>`;
  const row = m => `<div class="rw-l-row crew-row"><span>${m.me ? `${escapeHtml(m.name)} (you)` : escapeHtml(m.name)}</span>
    ${managing && !m.me ? `<button class="crew-chip" data-out="${escapeHtml(m.id)}">Remove</button>` : ''}
    ${m.me ? '<button class="crew-chip" id="crew-rename">Edit name</button>' : ''}
    <span class="rw-l-num">${m.miles} mi</span></div>`;
  body().innerHTML = `<h2 class="rw-l-title">${escapeHtml(c.name)}</h2>
    <div class="rw-l-card">
      <div class="rw-l-row"><span>This week</span><span class="rw-l-num">${c.miles} of ${c.goal} smooth mi</span></div>
      <div class="rw-l-bar crew-bar" role="img" aria-label="${c.miles} of ${c.goal} smooth miles"><i style="width:${Math.min(100, c.miles / c.goal * 100)}%"></i></div>
      <p class="rw-l-fine">${hit ? '<b class="crew-hit">Goal hit. Damn good week.</b> ' : ''}Starts over Monday. Each of you counts for up to ${c.cap} miles, so nobody has to carry it.</p>
      ${c.last ? `<p class="rw-l-fine">Last week: ${c.last.miles} of ${c.last.goal}${c.last.miles >= c.last.goal ? '. Goal hit.' : '.'}</p>` : ''}
    </div>
    ${alone ? invite : ''}
    ${star ? `<div class="rw-l-card crew-star"><div class="rw-l-card-h">Most improved</div>
      <div class="rw-l-row"><span>${star.me ? 'You' : escapeHtml(star.name)}</span><span class="rw-l-num">+${star.better}%</span></div>
      <p class="rw-l-fine">More of the miles driven smoothly than in the four weeks before.</p></div>` : ''}
    <div class="rw-l-card">${c.members.map(row).join('')}
      ${alone ? '' : '<p class="rw-l-fine">Your miles are live. Everyone else’s update once a day, so nobody can tell when you’re out driving.</p>'}
      ${c.owner && !alone ? `<button class="crew-link" id="crew-manage">${managing ? 'Done' : 'Remove someone'}</button>` : ''}
    </div>
    ${alone ? '' : invite}
    ${PRIVACY}
    <button class="crew-link" id="crew-leave">Leave crew</button>`;

  on('crew-manage', () => drawCrew(c, !managing));
  on('crew-rename', () => drawRename(c));
  on('crew-share', e => shareCode(c, e.currentTarget));
  on('crew-leave', () => confirmStep(c, 'Leave this crew?',
    alone ? 'You’re the only one in it, so the crew goes with you.' : 'The invite code changes when you go, so you’ll need a fresh one to get back in.', 'Leave', leaveCrew));
  body().querySelectorAll('[data-out]').forEach(b => b.addEventListener('click', () => {
    const m = c.members.find(x => x.id === b.dataset.out);
    confirmStep(c, `Remove ${escapeHtml(m.name)}?`, 'The invite code changes too, so the old one stops working.', 'Remove', () => removeMember(m.id));
  }));
}

/** `title` is trusted markup: names in it are already escaped. */
function confirmStep(c, title, why, yes, act){
  body().innerHTML = `<h2 class="rw-l-title">${title}</h2><p class="rw-l-sub">${why}</p>
    <form class="crew-form" id="crew-form"><p class="crew-err" id="crew-err" role="alert"></p>
    <button class="rw-l-btn" id="crew-go">${yes}</button>
    <button class="crew-link" id="crew-cancel" type="button">Never mind</button></form>`;
  on('crew-cancel', () => drawCrew(c));
  submit(act);
}

function drawRename(c){
  body().innerHTML = `<h2 class="rw-l-title">Your name here</h2>
    <form class="crew-form" id="crew-form" novalidate>
      ${field('crew-me', 'What your crew calls you', c.members.find(m => m.me)?.name || '', 'maxlength="24"')}
      <p class="crew-err" id="crew-err" role="alert"></p>
      <button class="rw-l-btn" id="crew-go">Save</button>
      <button class="crew-link" id="crew-cancel" type="button">Never mind</button>
    </form>`;
  on('crew-cancel', () => drawCrew(c));
  submit(async () => {
    const me = $id('crew-me').value.trim();
    return me ? renameMe(me) : { ok: false, error: 'bad_name' };
  });
}

async function shareCode(c, btn){
  const text = `Join my crew on Smooth AF Driving. Tap Crew, then "I have a code": ${prettyCode(c.code)}`;
  try {
    if (navigator.share) return await navigator.share({ text });
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
  } catch {}   // backed out of the share sheet; the code's still on screen
}
