// The full-screen page that opens over Rewards: a habit's lesson or the boss.
const el = () => document.getElementById('rw-lesson');

/** `html` is trusted markup: callers escape anything that came from outside. */
export function openSheet(label, html){
  const box = el();
  if (!box) return;
  box.innerHTML = `
    <div class="rw-topbar">
      <button class="rw-back" id="rw-l-back" aria-label="Back to Rewards">&#8249;</button>
      <span class="rw-title">${label}</span>
    </div>
    <div class="rw-l-body">${html}</div>`;
  box.classList.remove('hidden');
  box.scrollTop = 0;
  document.getElementById('rw-l-back').onclick = closeSheet;
}
export function closeSheet(){ el()?.classList.add('hidden'); }
export function sheetOpen(){ const b = el(); return !!b && !b.classList.contains('hidden'); }
