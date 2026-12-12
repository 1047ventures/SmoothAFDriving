// Injected by Vite at build time (see resolveVersion in vite.config.js). In CI
// this is the TestFlight build number, so what the app reports and what the
// build list shows are the same number. The fallback keeps tests and any
// non-Vite consumer working, since __APP_VERSION__ only exists after bundling.
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

// The one public link we hand out to share the app. It must point at the
// LIVE PWA, not the marketing brand site: smoothafdriving.com currently serves
// a separate Lovable marketing page with no funnel into the app, while the
// pages.dev host serves the real installable app + /install landing page.
// Centralized here so a future branded domain (e.g. app.smoothafdriving.com →
// Cloudflare Pages) is a one-line swap, not a hunt through share strings.
export const INSTALL_URL = 'https://smoothafdriving.pages.dev/install';

// ── Storage keys ──────────────────────────────────────────────────────────────
export const STORAGE_KEY        = 'smoothaf.drives.v1';
export const DEVICE_KEY         = 'smoothaf.device_id';
export const DEVICE_SECRET_KEY  = 'smoothaf.device_secret';
export const SYNCED_KEY         = 'smoothaf.synced_ids';
export const LIFETIME_SCORE_KEY = 'smoothaf.lifetime_score';
export const DRIVER_NAME_KEY    = 'smoothaf.driver_name';
export const DRIVER_FIRST_KEY   = 'smoothaf.driver_first';
export const DRIVER_LAST_KEY    = 'smoothaf.driver_last';
export const USER_EMAIL_KEY     = 'smoothaf.user_email';
export const ONBOARDED_KEY      = 'smoothaf.onboarded';
export const PROFILE_SYNCED_KEY = 'smoothaf.profile_synced';
export const CAR_PROMPTED_KEY   = 'smoothaf.car_prompted';
export const VEHICLE_KEY        = 'smoothaf.vehicle_type';
export const ACTIVE_DRIVE_KEY   = 'smoothaf.active_drive';
// Bumped when the scoring engine changes enough to warrant rescoring stored
// drives in place. rescoreStoredDrives() runs once per new value.
export const RESCORE_VERSION     = 9;
export const RESCORE_DONE_KEY    = 'smoothaf.rescore_version';
export const OSM_SPEED_CACHE    = 'smoothaf.osm_speed';
export const SOCIAL_HANDLES_KEY = 'smoothaf.social_handles';
export const SHARE_PROMPTED_KEY = 'smoothaf.share_prompted';
export const CORRIDORS_KEY      = 'smoothaf.corridors';
export const AUTH_KEY           = 'smoothaf.auth';
// Last OBD adapter connected, so the app can silently reconnect to it next time
// instead of making you re-pick from a scan every drive. Stores {deviceId,name}.
export const OBD_DEVICE_KEY     = 'smoothaf.obd_device';
// First-run visual intro shown once, before the first drive. Drive-first: it
// primes permissions and sets expectations but never asks anyone to sign up.
export const INTRO_SEEN_KEY     = 'smoothaf.intro_seen';
// Shown once, after a drive, to a signed-out driver: share this drive + sign in
// to keep it. Deferred to here (not the first open) so the ask lands after the
// value is felt and some social capital is on the line.
export const FIRST_CTA_KEY      = 'smoothaf.first_cta';
// Shown once, after a drive, to a driver with no name yet: "what's your name,
// Driver?" — a lightweight first/last capture for people who skipped full
// sign-up, so the leaderboard and operator view show a name, not a number.
export const NAME_PROMPTED_KEY  = 'smoothaf.name_prompted';
// Learning drills (Lesson → Drill → Proof): the active drill, earned habit
// badges and their bonus points. Never feeds the 0–100 drive score.
export const DRILLS_KEY         = 'smoothaf.drills';
// Bosses: hard-brake spots, the active boss and beaten ones. On this phone only.
export const BOSSES_KEY         = 'smoothaf.bosses';
// Ghost: a small outline of each run, so trips can be raced after tracks are shed.
export const RUNS_KEY           = 'smoothaf.runs';

// ── Supabase ──────────────────────────────────────────────────────────────────
// The anon key is public by design — it is the browser-facing key and carries no
// privileges beyond what row-level security grants. Lives here (not in
// supabase.js) so auth.js can use it without a circular import.
export const SB_URL  = 'https://dbreetxubxdxogmektxc.supabase.co';
export const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRicmVldHh1YnhkeG9nbWVrdHhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzczMjY5ODgsImV4cCI6MjA5MjkwMjk4OH0.hMeEhYpNNgZ67Nh9GnjwJvtSBbdQVhbdjiBBNNG5qe4';

export const MAX_STORED_DRIVES = 200;  // metadata-only restored drives are tiny (~600B each);
                                       // saveDrives() sheds GPS samples if the quota is hit.
export const OSM_CACHE_TTL  = 30 * 24 * 60 * 60 * 1000; // 30 days
export const OSM_CACHE_MAX  = 500;                        // LRU eviction above this

// ── Vehicle types ─────────────────────────────────────────────────────────────
export const VEHICLE_TYPES = [
  { id:'sedan',      label:'Sedan',        icon:'🚗' },
  { id:'crossover',  label:'Crossover',    icon:'🚙' },
  { id:'suv',        label:'Lux SUV',      icon:'🚐',
    imgFront:'vehicles/suv-front.jpg', imgRear:'vehicles/suv-rear.jpg' },
  { id:'sports',     label:'Sports Car',   icon:'🏎️' },
  { id:'convertible',label:'Convertible',  icon:'🚘' },
  { id:'truck',      label:'Pickup Truck', icon:'🛻' },
  { id:'hatchback',  label:'Hatchback',    icon:'🚗' },
  { id:'electric',   label:'Electric',     icon:'⚡' },
];

// ── Detection thresholds (tier-2 baseline) ────────────────────────────────────
// Tier 1 fires at 55% of these, tier 3 at 175%.
// Raised again — real-world drives showed too many false positive tier-1 accel/brake events.
export const DEFAULTS = {
  hardBrake:     4.5,   // m/s² — tier-1 fires at 2.48; normal city braking rarely exceeds this
  hardAccel:     4.0,   // m/s² — tier-1 fires at 2.20; normal on-ramp rarely triggers
  sharpTurn:     4.5,   // m/s² lateral — GPS heading jitter was causing false highway events
  emaAlpha:      0.25,  // more smoothing vs 0.32 — filters single-sample GPS spikes
  jerkThreshold: 5.5,   // m/s³ — gear-change / abrupt transmission event
};

// Mutable singleton — can be tuned at runtime
export const CFG = { ...DEFAULTS };

// ── Timing constants ──────────────────────────────────────────────────────────
export const EVENT_COOLDOWN_MS   = 1500; // 1.5s — prevents one brake from logging 3 events
export const CALIB_DURATION_MS   = 10000; // 10s calibration window
export const CALIB_MIN_PAIRS     = 5;     // need at least 5 GPS↔motion pairs
export const CALIB_MIN_SPEED_MPS = 2;     // only pair samples when moving
export const MOTION_BUF_SIZE     = 20;    // ring buffer depth (60Hz → ~330ms)

// ── Scoring constants ─────────────────────────────────────────────────────────
// Tier 1 subtle (55%) · tier 2 moderate (100%) · tier 3 harsh (175%) · tier 4 extreme (260%)
// TIER_MULT still weights the momentum-series chart; TIER_THRESH gates live
// event detection (the in-drive flashes). Both are display/feedback only now —
// the headline score comes entirely from analyzeDrive's dimensions.
export const TIER_MULT   = { 1: 0.14, 2: 1.0, 3: 2.4, 4: 4.0 };
export const TIER_THRESH = { 1: 0.55, 2: 1.0,  3: 1.75, 4: 2.6 };

// Plausibility cap on GPS-derived lateral acceleration (m/s²). Lateral is
// heading-change × speed, and a single-sample heading glitch at highway speed
// produces absurd phantom "turns" (10–28 g were seen in real drives). No street
// corner exceeds ~9 m/s² (~0.9 g), so we clamp to that and treat anything beyond
// it as GPS noise rather than driving. (See gps.js processSample.)
export const LAT_ACCEL_CAP = 9;
// The same idea for forward/back. GPS can jump at the start of a drive or send two
// fixes 10 ms apart, which reads as 7–28 g of "braking" (seen in real drives) and
// used to wreck the whole drive's smoothness. No car brakes or launches past ~1 g,
// so anything beyond is a glitch: ignored live, and skipped when scoring.
export const LONG_ACCEL_CAP = 10;
// Two GPS fixes closer together than this say nothing about acceleration.
export const MIN_ACCEL_DT_MS = 200;

// ── Three-Dimension Scoring display ──────────────────────────────────────────
// Trimmed from seven to the three the phone's sensors actually resolve, weighted
// by real signal. The four dropped (steering, cornering, transitions, throttle)
// were computed from 1 Hz GPS-derived lateral/jerk/flip data too coarse to ever
// move — they handed ~100 to every drive and only flattened the score. Lateral
// is deliberately NOT a scored axis: GPS heading jitter makes it untrustworthy
// (it was firing hundreds of phantom "sharp turns"). Smoothness rides the
// LONGITUDINAL signal (accel/brake), which heading noise cannot corrupt.
export const DIM_WEIGHTS = {
  smoothness: 0.50,
  momentum:   0.30,
  braking:    0.20,
};

export const DIM_DISPLAY = [
  { key: 'smoothness', label: 'Smoothness'          },
  { key: 'braking',    label: 'Braking Anticipation'},
  { key: 'momentum',   label: 'Momentum Management' },
];

// ── Scoring dials — calibrated against 25 real drives (median → ~80) ──────────
// Smoothness = 0.6·longitudinal-g + 0.4·jerk, each mapped through these anchors.
// Re-tune here as more varied drives come in. Targets: average 80–85, clean 90+,
// genuinely rough (stop-and-go / jerky) 45–65, ultra-smooth highway 95–100.
// Pedal-force anchors, re-fit against 21 real drives (Oct 2026). The old 0.15→1.2
// scale hit ZERO at 1.2 m/s² — below the app's own tier-1 "harsh" line (~2.2) — so
// any drive with ordinary speed changes (every town drive) was scored as if it were
// violent: smooth town drives sat at 59-75 while the highway read 95+. 0.30→2.5
// puts zero just past the harsh line; highway drives are unchanged (their p85 is
// ~0.1) and a genuinely rough drive still scores low.
export const SMOOTH_LA_LO    = 0.30; // p85 |longitudinal accel| (m/s²) scoring 100
export const SMOOTH_LA_HI    = 3.5;  // p85 |longitudinal accel| scoring 0 (was 2.5 until Nov 2026: city drives read firmer than they felt)
export const SMOOTH_JERK_LO  = 0.05; // mean |jerk| (m/s³) scoring 100
export const SMOOTH_JERK_HI  = 0.6;  // mean |jerk| scoring 0
// Throttle smoothness — the driver-input half the phone can't see. From the OBD
// throttle/pedal channel, p85 of |Δthrottle/dt| in %/s: a progressive squeeze is
// gentle, stabbing the pedal spikes it. Calibrated to real drives (gentle runs
// sit at p85 2–5.5 %/s; genuine stabbing runs far higher). Only applies when the
// drive actually carried throttle data — GPS-only drives are untouched.
export const SMOOTH_THR_LO   = 2;    // p85 |Δthrottle/dt| (%/s) scoring 100
export const SMOOTH_THR_HI   = 15;   // p85 |Δthrottle/dt| scoring 0
// The live score opens at the lifetime score and eases into this drive's own over
// this much moving time. Scored on the drive so far, its first minutes swing wildly
// (one quick move reads 25 points low at minute one, about 1 low by the end), so the
// early number leans on the lifetime score and the drive's own score takes over.
export const LIVE_SCORE_BLEND_SEC = 300;
// Above this, tapping End Drive asks first. A stray tap at speed cuts the trip in
// two and scores both halves on partial evidence, so the button is guarded while
// moving — but ending a drive normally happens parked, which stays one tap.
// ~10 mph: above a parking-lot crawl, below any real road speed.
export const END_CONFIRM_MPS = 4.5;
export const MOMENTUM_STOP_MAX = 6;   // full stops per mile that score 0 (was 4.5 until Nov 2026)
// Road's-fault vs yours: a stop forced by a red light, its queue, or a stop sign
// is far less avoidable than one with no signal nearby (a jam you didn't read, a
// rolling situation you mishandled). When a drive carries classified stop causes
// (drive.stopCauses, from signals.js), a forced stop counts this fraction toward
// momentum instead of a full stop. Not zero — stacking lots of stops still means
// a less-flowing drive — but heavily discounted. GPS-only / unclassified drives
// count every stop fully, exactly as before.
export const MOMENTUM_SIGNAL_WEIGHT = 0.25;

// Speed difficulty multiplier: holding the car smooth at speed is harder than at
// a crawl, so a smooth fast drive earns a bonus the same smoothness at low speed
// does not. Gated by the base score — sloppy-but-fast earns almost none.
export const SPEED_DIFF_LO_MPH = 25;  // at/below this avg moving speed: no bonus
export const SPEED_DIFF_HI_MPH = 65;  // at/above this: full bonus
export const SPEED_BONUS_MAX   = 5;   // max points added for a smooth, fast drive

// ── Ride Composure — how calm the cabin actually was ─────────────────────────
// From the 60 Hz accelerometer's vertical+pitch RMS (state.currentRoughness),
// stored per sample as `rr`. This is what the PASSENGER feels: rumble strips,
// wind/truck buffeting, road texture, and sway you didn't counter all spike it —
// a rougher ride than it could have been, whatever the cause. A smooth ride on a
// glassy road scores high; the same inputs on a bus getting shoved around does
// not. PROVISIONAL anchors — recalibrate once real mounted-phone drives land.
export const RIDE_RR_LO = 2.5;  // vertical RMS (m/s²) at or below which shake costs nothing (was 0.4 until Nov 2026: phone-mount and road texture read 1–3 on calm drives)
export const RIDE_RR_HI = 6.0;  // vertical RMS that scores 0 (rumble strips / heavy buffeting; was 3.0)

// A perfect 100 is meant to be nearly impossible. Without a ride-quality
// measurement (GPS-only drive, no mounted phone) we can't certify the cabin
// stayed calm, so such a drive is capped here — the top of the range is reserved
// for drives where the sensors actually confirmed a smooth ride.
export const NO_RIDE_DATA_CEILING = 95;
// The top of the scale is hard to reach by design, but a clean freeway cruise gets
// there for free: no stops (momentum 100), tiny pedal changes at speed, plus the
// speed bonus. A real drive (Nov 2026: 26 mi at 64 mph) scored 100 on base 95 + 4.7.
// Above SCORE_SOFT_TOP each point counts SCORE_TOP_SLOPE, and nothing reaches 100 (SCORE_CAP).
export const SCORE_SOFT_TOP  = 95;
export const SCORE_TOP_SLOPE = 0.5;
export const SCORE_CAP       = 99;



// ── Photo / garage keys ───────────────────────────────────────────────────────
export const CAR_PHOTO_KEY = 'smoothaf.car_photo';
export const CAR_POS_KEY   = 'smoothaf.car_pos';
export const REC_PHOTO_KEY = 'smoothaf.rec_photo';
export const REC_POS_KEY   = 'smoothaf.rec_pos';
export const GARAGE_KEY    = 'smoothaf.garage';

// ── Destination Drive (routing + effectiveness) ───────────────────────────────
// 'mapbox' uses Mapbox (traffic-aware) when a token is present, else falls back
// to 'osm' (free Nominatim+OSRM, no live traffic). So the app works before the
// key is set and goes traffic-aware automatically once VITE_MAPBOX_TOKEN exists.
export const ROUTING_PROVIDER = 'mapbox';
export const MAPBOX_TOKEN     = import.meta.env?.VITE_MAPBOX_TOKEN || '';
export const MAPBOX_BASE      = 'https://api.mapbox.com';
export const NOMINATIM_BASE   = 'https://nominatim.openstreetmap.org';
export const OSRM_BASE        = 'https://router.project-osrm.org';
// The target you're scored against is the raw route ETA times a buffer. Which
// buffer depends on where the ETA came from, and getting this wrong is exactly
// the "beat a 40-min drive by 14 minutes" bug: OSRM returns free-flow times with
// no lights or traffic, so 1.2 pads it toward reality — but that same 1.2 on top
// of a Mapbox traffic-aware ETA (which already counts lights and congestion)
// just hands you 20% of free time. Use routing.etaBuffer(), never the raw
// constant, so the value tracks the active provider.
export const ETA_BUFFER         = 1.2;    // OSRM: free-flow, needs real padding
export const ETA_BUFFER_TRAFFIC = 1.05;   // Mapbox driving-traffic: already realistic; a hair for final approach/parking
export const PACE_PENALTY     = 180;      // effectiveness points lost per unit of over-fraction
export const ARRIVAL_RADIUS_M = 200;      // must end within this of the destination for effectiveness to count

// A drive counts (is saved + scored) once it covers at least this far. Below it,
// there isn't enough road to say anything meaningful — a roll out of the driveway
// and back shouldn't land in your history. 0.3 mi is the floor.
export const MIN_DRIVE_MILES  = 0.3;
export const MIN_DRIVE_METERS = MIN_DRIVE_MILES * 1609.34;   // ≈ 483 m
// Off (was 15): a score that rewards beating the ETA rewards speeding, which is
// against the mission, and App Store guideline 1.4.3. Destination drives still show
// the ETA; it just doesn't move the score or points.
export const CLOCK_MAX_SWING = 0;    // max ± points the clock can move the score
export const CLOCK_BEAT_FULL = 0.20; // beating the (buffered) ETA by 20% = full +bonus
export const CLOCK_LATE_FULL = 0.20; // 20% over the (buffered) ETA = full -penalty
export const SCORE_MAX        = 100 + CLOCK_MAX_SWING; // drives can break 100 (rare)

// ── Smooth AF points ───────────────────────────────────────────────────────────
// Base: points per smooth mile. Bonus: beating the ETA multiplies the base, but
// only for drives at/above the smoothness gate — rough-but-fast earns nothing.
// The same gate stops the clock from lifting a rough drive's score.
export const POINTS_PER_SMOOTH_MILE = 10;

// ── Drills ────────────────────────────────────────────────────────────────────
// Tuned on the owner's last ~30 real drives (Dec 2026): with these numbers a
// smooth driver passes ~45–55% of drives per habit, so 2 of 3 is earned, not given.
export const DRILL_DRIVES      = 3;     // drives per drill
export const DRILL_PASS_NEEDED = 2;     // passes needed to earn the habit
export const DRILL_MIN_MILES   = 2;     // a drive this short can't prove a habit
export const DRILL_BASELINE_N  = 10;    // recent drives the target is set from
export const DRILL_BASELINE_MIN = 3;    // fewer than this → default target
export const DRILL_MARGIN      = 0.3;   // beat your usual rate by 30%…
export const DRILL_FLOOR       = 1.0;   // …or get under 1 per 10 mi, whichever is easier
export const DRILL_BRAKE_DIM_CAP = 90;  // braking score target: your usual, capped at 90
export const DRILL_BRAKE_DIM_DEFAULT = 85;
export const DRILL_BONUS       = 200;   // points for earning a habit (= 20 smooth miles)

// ── Ghost ─────────────────────────────────────────────────────────────────────
export const GHOST_MIN_MILES    = 1;     // shorter than this isn't a trip worth racing
export const GHOST_END_M        = 300;   // starts (and ends) this close match: parking varies
export const GHOST_PATH_M       = 80;    // this far off the other run's path = another road
export const GHOST_DETOUR_M     = 250;   // longest stretch off the path before it's a detour
export const GHOST_LENGTH_TOL   = 0.1;
export const GHOST_MAX_RUNS     = 60;
export const GHOST_CLOSE        = 3;     // smaller differences are noise, not skill

// ── Bosses ────────────────────────────────────────────────────────────────────
export const BOSS_MIN_DRIVES    = 3;    // separate drives with a hard brake there
export const BOSS_PASSES        = 3;    // separate clean drives through it to beat it
export const BOSS_RADIUS_M      = 60;   // brakes this close together are one spot
export const BOSS_MISS_RADIUS_M = 80;   // a hard brake this close means "not this time"
export const BOSS_MAX_ANGLE     = 45;   // same direction of travel, in degrees
export const BOSS_WINDOW_DAYS   = 120;  // older habits don't count against you
export const BOSS_MIN_HISTORY   = 5;    // readable drives before "no boss" means anything
export const BOSS_BONUS         = 300;  // points for beating one
export const POINTS_EVENT_WINDOW_MS = 8000;  // road within ±8s of a harsh event isn't "smooth"
export const POINTS_SMOOTH_GATE     = 80;    // efficiency needed to earn any clock reward
export const POINTS_PACE_BONUS_MAX  = 0;     // off, see CLOCK_MAX_SWING
// Traffic: the same smooth mile is harder in rush hour, so it earns more.
// ratio = the trip's time in traffic ÷ the same trip at 3am (Mapbox typical
// traffic), read right after the drive — or, for older drives, estimated from
// the same weekday and time. Below the floor it's ordinary daytime road (Denver
// midday ≈ 1.2×, Saturday ≈ 1.2×, weekday 8am ≈ 1.4×, 5pm ≈ 1.7–1.8×).
export const TRAFFIC_MIN_RATIO      = 1.25;  // under this, no traffic worth crediting
export const TRAFFIC_FULL_RATIO     = 2.0;   // twice the 3am time = full bonus
export const TRAFFIC_BONUS_MAX      = 0.5;   // heaviest traffic = +50% on the base
// Score: heavy traffic AMPLIFIES the drive, both ways. More cues to manage means
// skill (or its absence) shows more, so the distance from the pivot is stretched:
//   score = base + (base − PIVOT) × AMP_MAX × trafficFactor
// At full traffic a 90 becomes ~94.5 and a 60 becomes ~55.5. Light traffic: no change.
export const TRAFFIC_SCORE_PIVOT   = 75;   // the neutral drive — neither lifted nor dropped
export const TRAFFIC_SCORE_AMP_MAX = 0.3;  // full traffic stretches the gap from the pivot by 30%
export const TRAFFIC_FRESH_MS       = 20 * 60 * 1000; // only read traffic this soon after the drive ended
export const TRAFFIC_MIN_TRIP_M     = 1000;  // start→end closer than this (a loop) gets no traffic reading
export const TRAFFIC_MIN_FREE_SEC   = 120;   // trips under 2 min at 3am: the ratio is rounding noise

// ── Live ETA + pit-stop detection ──────────────────────────────────────────────
export const LIVE_ETA_REFRESH_MS = 60000;  // re-fetch the traffic-aware ETA at most this often
export const PIT_SPEED_MPS       = 0.7;     // below this the car is "stationary"
export const PIT_STOP_MS         = 180000;  // a stationary run this long = a pit stop (gas/coffee),
                                            // not a traffic light — its whole duration is excluded
                                            // from the clock so a mid-drive stop can't make you "late".
