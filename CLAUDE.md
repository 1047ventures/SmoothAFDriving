# Smooth AF Driving — Developer Guide

## ⚠️ How the owner wants you to work (operating rule)

This is a fast-moving solo project. The owner drives from short messages, often
from a phone, and expects you to carry the detail.

- **Make the obvious technical call yourself.** Push to `main` and let CI ship;
  pick the sensible default; run the dry-run then apply. Do NOT stop to ask
  permission for routine engineering decisions — decide, state what you did in
  one line, move on. Reserve questions for things only the owner can answer:
  destructive/irreversible actions, spending money, credentials, or a real
  product/direction fork.
- **Answer in three sections, needs-you first.** Lead every substantive reply
  with **🔴 NEEDS YOU** (things blocked on the owner — the ask, then why, one
  line each). Then **⚠️ PROBLEMS** (errors hit and what you did, including your
  own mistakes). Then **✅ DONE** (completed work, one line each). Detail, logs,
  and code are offered on request, not dumped by default.
  - **The red header is an alarm — only raise it for a real, current blocker.**
    If nothing genuinely needs the owner, **omit the 🔴 NEEDS YOU section
    entirely** — do not write "NEEDS YOU — nothing", and never put optional,
    "worth a look", or FYI items under it. A red alert with nothing behind it
    reads as manufactured urgency and erodes trust. Non-blocking suggestions go
    in ✅ DONE or a plain closing line, not under the alarm.
- **When the owner has to do something, find the path with the least owner
  effort — not the "proper" one.** Before handing over a multi-step chore, ask
  what the smallest thing they could do is, and do everything else yourself.
  Example: a broken GitHub secret blocked an auto-migrate job; instead of walking
  them through Supabase's connection-string screens, the fix was one SQL block
  pasted into the SQL editor (or handed to Supabase's AI) — the infra fix became
  optional. Prefer: one paste / one click / one command they run, with the exact
  text ready to copy. Never make them hunt through a dashboard you can't see; if
  a UI step is unavoidable and unclear, ask for a screenshot instead of guessing.
  Then verify the result yourself.
- **Don't burn tokens on ceremony.** Pushing is cheap; what's expensive is repeated
  verification loops, polling, re-reading big files, and republishing the roadmap
  for every small step. So:
  - **Batch per task, not per step.** Commit locally as you go; push once when a
    task is finished (or when the other session needs it). One roadmap update +
    publish per finished task, not per edit.
  - **Targeted tests only.** Run the test files that cover what changed, with a
    hard time cap. Vitest is very slow on this Mac (repo is in iCloud-synced
    Documents) — never wait on a full-suite run; CI-equivalent safety comes from
    `npm run build` + the targeted files. Skip tests entirely for CSS/markup-only
    changes and verify visually instead.
  - **Measure before screenshotting.** Get positions/gaps via one JS call; take one
    screenshot at the end as proof, not one per tweak.
  - **Don't poll.** Use a single bounded wait; if something hangs, kill it and move
    on rather than re-checking it.
  - **Short replies.** Lead with the answer; skip recaps of what was already said.
- **Verify against the running system, then say so plainly.** See the rule
  below. When something failed, report it with the evidence; don't smooth it
  over.

## Before a push to `main` (it ships)

- What to build and how it should feel: `docs/PRODUCT.md`, `docs/DESIGN.md`. What to protect: `docs/SECURITY.md`.
- Run the `verify` skill. It opens every screen at phone size and plays a demo drive to the recap.
- Then run `/code-review` on the change and fix what it finds. It reads `REVIEW.md`. This covers the adversarial
  reviewer asked for below; CSS-only and docs-only changes can skip it.
- **In a cloud session,** everything except the phone, the car and the iOS build can be checked. Claude Projects don't run
  the wake hook, so start with `git fetch origin && git log --oneline HEAD..origin/main`.
- A weekly upkeep run, or anything you weren't asked to ship, goes on a branch with a pull request, never to `main`.

## ⚠️ Working alongside another session (operating rule)

The owner runs **two sessions at once** — desktop here plus a phone / remote /
cloud session — and **both push to `origin/main`** (no feature branches; keep the
history linear). That only stays painless if both sessions follow this exactly:

- **The push loop, every time — not just on wake:**
  `git add … && git commit` → `git pull --rebase origin main` → (resolve any
  conflict) → `git push`. The rebase replays your commit on top of whatever the
  other session pushed, so `main` stays linear and a non-fast-forward rejection
  becomes a clean replay instead of a merge knot. A wake-time sync is stale the
  moment the other session pushes, so re-pull right before pushing.
- **Commit small, push often.** Two writers on one branch is fine when each
  change is small and lands fast; a big uncommitted pile is what turns a rebase
  into a fight.
- **Never force-push `main`** — it's shared. If a rebase gets messy, stop and
  reconcile by hand; don't `--force`.
- **Stay in separate files.** Same-file simultaneous edits are the ONLY thing
  that makes both-on-main hurt — everything else the rebase loop absorbs. Keep
  the two sessions on different files/features and say what you touched in the
  commit message. `docs/roadmap.html` is the one file both will want; whoever
  edits it commits+pushes immediately so it never sits diverged.
- **Push code before you claim it shipped.** Never move a roadmap item to
  "Shipped" whose commit isn't on `origin/main` yet — that's how the roadmap gets
  ahead of the code. Publishing the artifact is not shipping; the push is.
- **The roadmap is the sharpest conflict** — one HTML file both edit, and the
  artifact publish 409s on a stale base. Before editing `docs/roadmap.html`,
  re-read the current copy (origin, or WebFetch the live artifact); merge your
  change on top; publish AND commit together. On a publish 409, re-read and
  merge — only pass `force` when you've verified the other version is stale with
  nothing to keep.

## Task ledger

Two number spaces, so they never collide:

- **`T#` = shipped ledger.** `TASKS.md` numbers every shipped task from git (T1 =
  first commit), **derived, not hand-maintained** — regenerate with
  `python3 scripts/build-task-ledger.py` after shipping so it never goes stale.
  A task's T-number is its commit's position and never changes.
- **`Q#` = the open queue.** The roadmap's not-yet-shipped tasks are Q1, Q2, …
  in reading order (waiting → in progress → up next). When a Q item ships it
  leaves the queue and reappears in the ledger with its own T-number; the
  remaining Q items renumber. Reference open work as "Q3", shipped as "T150".

Roadmap task badges are tinted by status (`.tn--ship` green, `.tn--prog` gold,
`.tn--next` tangerine, `.tn--wait` amber, `.tn--pend` amber for claimed-but-
unpushed). Keep the colour matching the lane when you add or move a task.

The top of the roadmap is an always-open **Where we stand** briefing — the owner
juggles ~10 projects and uses it to get back up to speed in seconds. Update it
with **every** ship, in the same commit:
- **Now** — the current focus and its pieces (done ✓ / next → / later).
- **Last shipped** — the **4 most recent** T# with their date and `data-at`
  (commit time); add at the top, drop the oldest. Each links to its milestone
  entry. Lines newer than the owner's last visit get a NEW badge automatically.
- **Next** — the top 2 Q items. **Needs you** — mirrors that section.
Older shipped work lives in Major milestones and `TASKS.md`, not the glance.

## The wake routine (SessionStart hook)

`.claude/settings.json` runs `.claude/wake-check.sh` at the start of every
session. It does two things, and its output arrives as context:

1. **Repo sync.** It `git fetch`es and reports any commits another session —
   **phone, remote, or cloud** — pushed since this clone last looked. If the
   desktop is behind and clean, fast-forward (`git pull --ff-only`); if there's
   local uncommitted/unpushed work, **merge on top, never clobber**. After
   pulling someone else's work, **reflect any user-facing changes in
   `docs/roadmap.html` and re-publish** — the roadmap must not lag the code.
2. **CEO briefing.** It prompts you to spawn the `ceo` subagent
   (`.claude/agents/ceo.md`, a bootstrapping-founder advisor). Spawn it (Agent
   tool, `subagent_type: "ceo"`), let it read git history / roadmap / workflow,
   and **open by relaying its briefing** — the one highest-leverage move, a
   momentum read, owner-only blockers, and a kill/defer list. If the owner leads
   with a specific task, do that first, then surface the CEO's take. It's
   read-only and advisory; it never edits code.

The owner asked for both. Don't skip them unless they say to.

## ⚠️ Verify with subagents — everything, not just UI (operating rule)

**Nothing is "done" because it was written and the tests passed.** Dispatch
subagents to independently test and verify every change before calling it
complete, and run them in parallel when they don't depend on each other.

Verify against the **running system**, not the diff. The bugs that have actually
cost time here were all invisible in the code and obvious the moment something
real was exercised:

- The project mailed **8-digit** codes into a **6-character** field. Both halves
  read fine on their own; only checking the live auth config found it.
- A setup script aborted on a cosmetic step *before* configuring the mailer, so
  a failed run looked like a successful one.
- A roadmap was published but never committed, so the artifact and the repo
  silently diverged.

What that means in practice:

- **UI change** → a UI/UX-expert subagent that renders and critiques it (below).
- **Backend / config / infra change** → a subagent that queries the live thing
  and reports what it actually found — the REST endpoint, the auth config, the
  workflow log — never just "the script says it worked".
- **Anything non-trivial** → an adversarial reviewer whose job is to find the
  failure case, and a fresh-eyes agent that reads the change cold.
- **Claims from another agent or handoff doc are input, not truth.** Re-derive
  anything load-bearing yourself; two such claims have already been wrong.

Spawn as many as the work warrants. The cost of an extra agent is trivial next
to shipping a build that can't sign in.

## ⚠️ Build log & roadmap — update at EVERY opportunity (operating rule)

`docs/roadmap.html` is how the user tracks this project. Treat it as part of the
deliverable, not documentation to catch up on later.

Update it **every time** anything below changes — not just when asked, and not
only at the end of a session:

- something ships, or starts, or gets unblocked
- a user action item is added, resolved, or turns out to be unnecessary
- a diagnosis changes — *especially* when an earlier entry turns out to be wrong
- a flagged/tech-debt item's shape changes, even if it isn't fixed

Re-stamp the "Updated" line, publish to the existing artifact URL, **and commit
the file in the same breath** — details in "Roadmap artifact" below. An entry
that is merely stale is worse than no entry: the user makes decisions from it.

## ⚠️ UI/UX changes — ALWAYS visually verify (operating rule)

Any change that affects the rendered UI (CSS, HTML/markup, layout, or JS that
changes what's on screen) MUST be **visually reviewed before it's called done** —
never ship UI on "build passes / tests green" alone.

The required step: dispatch a **UI/UX-expert subagent** that actually *renders*
the affected screen(s) and critiques them. It should drive Playwright (Chromium
is preinstalled at `/opt/pw-browsers`; `PLAYWRIGHT_BROWSERS_PATH` is set) against
the deploy-preview URL or a local `npm run preview`, at a phone viewport, then:
- navigate to the changed screen(s) (mock geolocation/permissions to reach
  in-drive screens; or toggle DOM state via `page.evaluate` to force a state like
  the pace strip visible), take **screenshots**, and read them back,
- critique layout, legibility, spacing, overlap, alignment, and overall feel,
- report concrete fixes.

Then fix what it finds and re-verify. This applies to every UI change, every PR —
no exceptions, even for "one-liner" tweaks.

## Architecture Overview

Vanilla JS PWA. No framework. Vite for bundling + Vitest for tests.

```
src/
  main.js                     Entry point — DOMContentLoaded init, event handler wiring, SW registration
  constants.js                All constants: storage keys, DEFAULTS, CFG, VEHICLE_TYPES, timing params
  state.js                    Mutable runtime singletons: state, calib, resetState(), resetCalib()

  services/
    storage.js                localStorage R/W: drives, lifetime score, driver name, device ID
    drive.js                  Drive lifecycle: persist (crash recovery), finalize, recover
    scoring.js                Scoring algorithm: scoreFromEvents, analyzeDrive, driveCoaching, personas
    supabase.js               Cloud sync: drive upload, leaderboard fetch/write
    wakeLock.js               navigator.wakeLock wrapper
    sensors/
      gps.js                  GPS processing: processSample, detectEvent, detectEventWithThresh, onGpsUpdate
      motion.js               DeviceMotion: calibrateAxes (least-squares axis solve), createMotionHandler

  ui/
    router.js                 showScreen(name) — toggles .active class on screen sections
    home.js                   renderHomeStats, renderDriveList
    record.js                 startRecording, stopRecording, updateLiveUI, flashEvent, speakEvent
    review.js                 renderReview, Leaflet map, enterMapFilter, clearMapFilter
    leaderboard.js            openLeaderboard, openSignupModal
    rewards.js                renderRewards
    garage.js                 Garage sheet, vehicle forms, car photo management, repositioning

  utils/
    dom.js                    $ and $$ selector helpers
    math.js                   mpsToMph, metersToMiles, fmtDuration, fmtScore, haversine, clamp, pct, linMap
    linalg.js                 dot3, norm3, normalise3, gaussElim3, solveLS3
    color.js                  harshnessToColor, forceSegmentColor, scoreColor, dimColor

  styles/
    index.css                 @import chain — the only file you need to reference
    variables.css             :root custom properties (colors, fonts)
    global.css                Reset, animations, shared utility classes
    home.css / record.css / review.css / garage.css / leaderboard.css / rewards.css / modals.css

  tests/
    math.test.js              Unit tests for utils/math.js
    linalg.test.js            Unit tests for utils/linalg.js
    color.test.js             Unit tests for utils/color.js
    scoring.test.js           Unit tests for scoring algorithm
    storage.test.js           Unit tests for localStorage layer
    sensors.test.js           Unit tests for event detection
```

## Key Design Decisions

### Shared mutable state
`state` and `calib` are module-level objects exported from `state.js`. They are mutated directly everywhere — this is intentional for a single-user PWA with no concurrent access.

### Circular dependency avoidance
Services never import from UI. Cross-layer calls use callbacks:
- `toggleFavoriteDrive(idx, { onUpdate })` — storage calls `onUpdate?.()` instead of `renderDriveList()`
- `deleteDrive(idx, { onUpdate })` — same
- `finalizeAndReview({ onReview, onListUpdate })` — calls `onReview(drive)` and `onListUpdate?.()` instead of importing render functions
- `checkRecoveredDrive({ onListUpdate })` — same
- `onGpsUpdate({ flashEvent, speakEvent, setCalibUI, calibrateAxes })` — callbacks injected from `record.js`

### CSS architecture
One file per screen. Never add a new override block at the bottom — edit the existing block. The `v3` comment sections in each CSS file are the canonical active rules; the `v1` rules above them are legacy kept for structural reference.

### Service worker
`public/sw.js` is copied to `dist/` unchanged by Vite. Bump `CACHE` version on every deploy. The `SHELL` array does **not** include hashed JS/CSS filenames — Vite handles those via `dist/index.html` which `sw.js` caches via `network-first`.

### Scoring pipeline
```
GPS 1Hz → processSample() → speed, longAccel (from speed change) ─┐
Motion 60Hz → roadRoughness (vertical + pitch, 6s window) ────────┼→ analyzeDrive() → score
OBD (when connected) → throttle ──────────────────────────────────┘
Motion 60Hz → peak-hold 500ms → detectEventWithThresh() → events[] (never scored)
```

`analyzeDrive` scores three things: smoothness 50%, momentum 30%, braking 20%,
plus a speed bonus and a traffic stretch. **The accelerometer and gyro reach the
score only through road roughness (ride composure).** Pedal smoothness and braking
come from GPS speed changes. Events feed the recap's counts, coaching and car wear,
not the score. Motion calibration gets one 10-second try that starts with the
drive, so a driver who waits 10+ seconds to pull away usually fails it, and each
drive records the outcome in `drive.sensor`. `docs/values.html` holds the live rubric.

Raw 60 Hz motion is saved for the owner's account only (`services/sensors/rawCapture.js`,
private `raw-motion` bucket); read it back with `scripts/pull-raw.sh` and
`scripts/raw-decode.py`.

### Drive recovery (iOS background eviction)
Every 30s during a live drive, `persistActiveDrive()` snapshots state to `localStorage`. On startup, `checkRecoveredDrive()` checks for a saved snapshot and restores it as a completed drive if it's <4h old and has ≥20 samples.

`stopRecording()` sets `state.recording = false` as its **first** line to prevent the 200ms ticker from re-saving after `clearActiveDrive()` clears the key.

## Roadmap artifact

`docs/roadmap.html` is the source of truth for the build log / roadmap the user
reads. It is published as an Artifact at:

```
https://claude.ai/code/artifact/248fed84-e783-4407-b137-4dc0b291ed33
```

Update it whenever the user's action items change or something ships. Edit the
file, then publish with **both** `file_path: docs/roadmap.html` and that `url` —
publishing without the `url` creates a second artifact and orphans the link the
user has bookmarked. Keep `favicon: 🏎️` stable, and **always re-stamp the
"Updated" line in the header**; changing content without the date makes the page
look stale to the user. **Pull that stamp from the real clock — run `date` and
use what it returns.** Do not guess or infer the date/time from context; that
has already put a wrong date on the page.

## Home screen audit artifact

`docs/home-audit.html` is a second published page, linked from the roadmap:

```
https://claude.ai/code/artifact/5b0f3541-951e-49af-bbb7-05e0fdc3fb85
```

Same rules as the roadmap — publish with **both** `file_path` and that `url`,
keep `favicon: 🏠`, and re-stamp the "Reviewed" line. Update it when home-screen
elements are added, linked, or removed, so it never describes a screen that no
longer exists.

## Values & Vision artifact

`docs/values.html` is the product manifesto: what the app is, the order we
decide in (better drivers → tell the truth → safety third), the principles and
where each shows up in the code, the live scoring rubric, and the driving
fingerprint. It replaced "The Driving Fingerprint" at the same link:

```
https://claude.ai/artifact/FQXsHZgozpP5AzLC15Dkcm
```

Publish with **both** `file_path` and that `url`. Its numbers quote the live
code (src/constants.js, points.js, improvement.js) — when a scoring constant
changes, update the rubric section in the same commit.

## Wireframes artifact

`docs/wireframes.html` is the designer handbook: every screen as a wireframe
with numbered callouts (what each element is, where each tap goes), the
first-run journey, a navigation map, and an audit of bloat / dead ends /
missing links.

```
https://claude.ai/artifact/U1wfQmHGQ9D912xE1gVXJR
```

Publish with **both** `file_path` and that `url`. When a screen, link or prompt
changes, update its entry (the SCREENS array in the page script) and re-check
the audit table in the same commit.

## ⚠️ Two lockfiles — keep both in sync (operating rule)

Cloudflare Pages detects `bun.lock` and runs `bun install --frozen-lockfile`;
the iOS GitHub Action uses `npm ci` with `package-lock.json`. **Any change to
`package.json` must update BOTH** (`npm install <pkg>` then `bun install`), or the
other host's build fails — silently freezing the web app and `/admin` on old code.
This happened once (a plugin was added to npm only; every deploy failed for a day).
After pushing, check the Cloudflare Pages + iOS checks actually went green.

## ⚠️ What changed — every build says so (operating rule)

Any commit that changes what someone using the app sees or feels ends with a
`What-changed:` line next to `Co-Authored-By:`, written for them: one plain
sentence, no internals. Skip it for internal-only commits. No file to maintain:

- **TestFlight:** after each upload, CI collects the lines since the last successful
  build and sets that build's "What to Test" (`scripts/whats-new.sh`,
  `scripts/testflight-notes.mjs`). A build with none says "Behind-the-scenes fixes."
- **App Store:** tag each release `appstore-<version>`, and draft the next "What's
  New" from `scripts/whats-new.sh appstore-<last version>`.

## Commands

```bash
npm run dev          # Vite dev server with HMR
npm run build        # Production build → dist/
npm run preview      # Preview the dist/ build locally
npm test             # Run all tests (Vitest)
npm run test:watch   # Watch mode
npm run test:coverage # Coverage report → coverage/
```

## Deploy

**Cloudflare Pages is the one and only host.** It runs `npm run build`, serves
`dist/`, auto-detects the `functions/` directory at the repo root for serverless
endpoints (`/api/*`), and applies `public/_redirects`. Netlify and Vercel were
retired (the old `netlify.toml`, `vercel.json`, `netlify/` functions and the
Netlify deploy workflow are gone) — the app, the `/api/*` functions, the admin
dashboard and signup capture all run on Cloudflare.

- Serverless endpoints: `functions/api/*.js` (Cloudflare Pages Functions). Env
  vars (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ADMIN_PASSWORD`, optional
  `RESEND_*`) are set in the Cloudflare Pages project settings, not in the repo.
- Shared pure logic used by functions + tests lives in `src/shared/`.
- Redirects (`/tracker`, etc.) live in `public/_redirects`.

## Migrations
New files in `supabase/migrations/` don't apply themselves. Run the Supabase Setup workflow with `dry_run=true`, read what it would apply, then run it with `dry_run=false`.

## Branches
- `main` — production, and the only branch in use

## What lives where
Everything served lives in `public/` (copied to `dist/` as-is: `sw.js`, `manifest.json`,
`icons/`, `vehicles/`, `_headers`, `_redirects`, `admin.html`, `install.html`). Files at the
repo root are NOT deployed — the pre-Vite `app.js`, root `sw.js` and mockups were
removed in the Oct 2026 sweep. `assets/icon.png` is the source for `@capacitor/assets`.
