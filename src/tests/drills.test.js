import { describe, it, expect, beforeEach } from 'vitest';
import {
  qualifies, driveRate, drillTarget, gradeDrive, drillOutcome, newDrill, advanceDrills,
  settleDrills, startDrill, drillPoints, habitStatus,
} from '../services/drills.js';
import { EVENT_ERA_START } from '../services/improvement.js';
import { DRILL_BONUS, DRILL_FLOOR } from '../constants.js';

const MI = 1609.34;
let t0 = EVENT_ERA_START + 86400000;
const ev = (type, n, tier = 2) => Array.from({ length: n }, (_, i) => ({ type, tier, t: i }));
const drive = ({ mi = 10, events = [], braking = 95, at, ...rest } = {}) => ({
  startTime: at ?? (t0 += 3600000), distanceMeters: mi * MI, score: 85, simulated: false,
  samples: [{ lat: 0, lon: 0, t: 0 }, { lat: 0, lon: 0.01, t: 1000 }],
  events, dims: { braking }, ...rest,
});
const empty = () => ({ active: null, earned: {}, last: null });

describe('qualifies', () => {
  it('needs a track, events era, ≥ 2 mi, real and scored', () => {
    expect(qualifies(drive())).toBe(true);
    expect(qualifies(drive({ mi: 1.9 }))).toBe(false);
    expect(qualifies(drive({ samples: [] }))).toBe(false);
    expect(qualifies(drive({ simulated: true }))).toBe(false);
    expect(qualifies(drive({ score: null }))).toBe(false);
    expect(qualifies(drive({ at: EVENT_ERA_START - 1 }))).toBe(false);
    // Cloud-restored: had events, lost them — can't prove a clean drive.
    expect(qualifies(drive({ events: [], eventCount: 4 }))).toBe(false);
  });
});

describe('driveRate', () => {
  it('is events per 10 mi, tier-filtered', () => {
    const d = drive({ mi: 20, events: [...ev('brake', 2), ...ev('brake', 3, 1), ...ev('accel', 5)] });
    expect(driveRate(d, 'brake', 2)).toBeCloseTo(1);
    expect(driveRate(d, 'brake', 1)).toBeCloseTo(2.5);
  });
});

describe('drillTarget', () => {
  it('beats a rough driver’s usual by 30% on hard events', () => {
    const base = [1, 2, 3].map(() => drive({ mi: 10, events: ev('accel', 10) }));
    const t = drillTarget('launch', base.reverse());
    expect(t.minTier).toBe(2);
    expect(t.target).toBeCloseTo(7);
  });
  it('never asks for less than the floor', () => {
    const base = [1, 2, 3].map(() => drive({ mi: 10, events: [...ev('turn', 1), ...ev('turn', 1, 1)] }));
    const t = drillTarget('corner', base);
    expect(t.target).toBeGreaterThanOrEqual(DRILL_FLOOR);
  });
  it('counts mild events too once hard ones are already rare', () => {
    const base = [1, 2, 3].map(() => drive({ mi: 10, events: ev('brake', 4, 1) }));
    const t = drillTarget('coast', base);
    expect(t.minTier).toBe(1);
    expect(t.target).toBeCloseTo(2.8);   // 4/10mi usual → 30% under
  });
  it('defaults with too little history, and sets a braking bar for coast', () => {
    const t = drillTarget('coast', [drive()]);
    expect(t).toMatchObject({ minTier: 2, target: DRILL_FLOOR, brakeMin: 85 });
    expect(drillTarget('launch', []).brakeMin).toBe(null);
  });
  it('caps the braking bar at 90 and uses the median', () => {
    const base = [99, 98, 40].map(b => drive({ braking: b }));
    expect(drillTarget('coast', base).brakeMin).toBe(90);
  });
  it('ignores drives after the cutoff and short ones', () => {
    const base = [1, 2, 3].map(() => drive({ events: ev('accel', 10) }));
    const short = drive({ mi: 1, events: ev('accel', 50) });
    const late = drive({ events: ev('accel', 50) });
    const t = drillTarget('launch', [late, short, ...base], late.startTime);
    expect(t.target).toBeCloseTo(7);
  });
});

describe('gradeDrive', () => {
  const drill = { habit: 'coast', minTier: 2, target: 1, brakeMin: 90 };
  it('passes at or under the target with a good braking score', () => {
    expect(gradeDrive(drill, drive({ mi: 10, events: ev('brake', 1), braking: 92 })).pass).toBe(true);
  });
  it('fails over the target or under the braking bar', () => {
    expect(gradeDrive(drill, drive({ mi: 10, events: ev('brake', 2), braking: 99 })).pass).toBe(false);
    expect(gradeDrive(drill, drive({ mi: 10, events: [], braking: 89 })).pass).toBe(false);
  });
  it('skips (not fails) a coast drive with no braking score', () => {
    expect(gradeDrive(drill, drive({ mi: 10, events: [], dims: {} }))).toBe(null);
    expect(gradeDrive(drill, drive({ mi: 10, events: [], dims: { braking: NaN } }))).toBe(null);
  });
  it('only counts the habit’s own event type', () => {
    const d = drive({ events: ev('turn', 40) });
    expect(gradeDrive({ habit: 'launch', minTier: 2, target: 1 }, d).pass).toBe(true);
  });
});

describe('drillOutcome', () => {
  const r = (...p) => p.map(pass => ({ pass }));
  it('decides as soon as the maths is decided', () => {
    expect(drillOutcome(r(true))).toBe(null);
    expect(drillOutcome(r(true, true))).toBe('earned');
    expect(drillOutcome(r(false, false))).toBe('missed');
    expect(drillOutcome(r(true, false))).toBe(null);
    expect(drillOutcome(r(false, true, true))).toBe('earned');
    expect(drillOutcome(r(true, false, false))).toBe('missed');
  });
});

describe('advanceDrills', () => {
  const start = (habit = 'launch') => ({ ...empty(), active: { ...newDrill(habit, [], t0), minTier: 2, target: 1 } });

  it('only counts qualifying drives that started after the drill', () => {
    const st = start();
    const before = drive({ at: st.active.startedAt - 1 });
    const short = drive({ mi: 1 });
    const { state, changed } = advanceDrills(st, [short, before]);
    expect(changed).toBe(false);
    expect(state.active.results).toHaveLength(0);
  });

  it('earns the habit and its bonus after 2 passes, and is idempotent', () => {
    let st = start();
    const a = drive(), b = drive();
    st = advanceDrills(st, [a]).state;
    expect(st.active.results).toHaveLength(1);
    st = advanceDrills(st, [b, a, a]).state;   // newest-first, with a repeat
    expect(st.active).toBe(null);
    expect(st.last.outcome).toBe('earned');
    expect(st.earned.launch.bonus).toBe(DRILL_BONUS);
    expect(drillPoints(st)).toBe(DRILL_BONUS);
    const again = advanceDrills(st, [drive(), b, a]);
    expect(again.changed).toBe(false);
  });

  it('misses after 2 fails and stops grading extra drives', () => {
    const st = start();
    const bad = () => drive({ events: ev('accel', 20) });
    const { state } = advanceDrills(st, [bad(), bad(), drive()].reverse());
    expect(state.last.outcome).toBe('missed');
    expect(state.last.results).toHaveLength(2);
    expect(state.earned).toEqual({});
    expect(habitStatus(state, 'launch')).toBe('missed');
  });

  it('keeps frozen results even when the old drive loses its track', () => {
    let st = start();
    const a = drive();
    st = advanceDrills(st, [a]).state;
    const stripped = { ...a, samples: [] };
    st = advanceDrills(st, [stripped]).state;
    expect(st.active.results).toHaveLength(1);
    expect(st.active.results[0].pass).toBe(true);
  });

  it('never re-pays an already-earned habit', () => {
    let st = { ...start(), earned: { launch: { at: 1, bonus: DRILL_BONUS } } };
    st = advanceDrills(st, [drive(), drive()]).state;
    expect(drillPoints(st)).toBe(DRILL_BONUS);
  });
});

describe('robustness', () => {
  it('drops corrupt saved drills instead of crashing', () => {
    const bad = { active: { habit: 'nope', startedAt: 0, results: [], target: 1 }, earned: {}, last: null };
    expect(advanceDrills(bad, [drive()]).state.active).toBe(null);
    const noRes = { active: { habit: 'launch', startedAt: 0, target: 1 }, earned: {}, last: null };
    expect(advanceDrills(noRes, [drive()]).state.active).toBe(null);
  });
  it('ignores NaN braking when setting the bar', () => {
    const base = [NaN, NaN, NaN].map(b => drive({ braking: b }));
    expect(drillTarget('coast', base).brakeMin).toBe(85);
  });
});

describe('storage round trip', () => {
  beforeEach(() => localStorage.clear());
  it('starts, settles and reports status', () => {
    startDrill('coast', []);
    let st = settleDrills([]);
    expect(habitStatus(st, 'coast')).toBe('active');
    const later = Date.now() + 1000;
    st = settleDrills([drive({ at: later + 2, braking: 95 }), drive({ at: later + 1, braking: 95 })]);
    expect(habitStatus(st, 'coast')).toBe('earned');
    expect(drillPoints()).toBe(DRILL_BONUS);
  });
});
