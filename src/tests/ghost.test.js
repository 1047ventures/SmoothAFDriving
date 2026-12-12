import { describe, it, expect, beforeEach } from 'vitest';
import { advanceRuns, biggestSwings, ghostRecapLine, nameTrip, pedalSmoothness, raceResult, repeatTrips, sameTrip, toRun } from '../services/ghost.js';
import { loadRuns, saveRuns } from '../services/storage.js';
import { RESCORE_VERSION } from '../constants.js';

// An invented 3 km L-shaped trip, 10 m per fix.
const M = 1 / 111111, DAY = 86400000;
const L_PATH = Array.from({ length: 301 }, (_, i) => i <= 150 ? [i * 10, 0] : [1500, (i - 150) * 10]);
const LOOP = Array.from({ length: 401 }, (_, i) => i <= 100 ? [i * 10, 0] : i <= 200 ? [1000, (i - 100) * 10] : i <= 300 ? [1000 - (i - 200) * 10, 1000] : [0, 1000 - (i - 300) * 10]);
function drive(day, { path = L_PATH, rough = () => 0.1, speed = 10, rr = null, ...rest } = {}){
  const samples = path.map(([y, x], i) => ({ lat: y * M, lon: x * M, t: Math.round(i * 10000 / speed), speed, la: (i % 2 ? 1 : -1) * rough(i), ...(rr ? { rr } : {}) }));
  return { startTime: day * DAY, score: 80, simulated: false, distanceMeters: path.length * 10, samples, events: [], ...rest };
}
const R = d => toRun(d);

describe('same trip', () => {
  it('matches the same roads the same way', () => {
    expect(sameTrip(R(drive(1)), R(drive(2)))).toBe(true);
    expect(sameTrip(R(drive(1)), R(drive(2, { path: L_PATH.map(([a, b]) => [a + 8, b + 8]).slice(5) })))).toBe(true);
  });
  it('rejects the way back, a detour, a different road and a backwards loop', () => {
    const a = R(drive(1));
    expect(sameTrip(a, R(drive(2, { path: [...L_PATH].reverse() })))).toBe(false);
    const detour = L_PATH.map(([y, x], i) => [y, i > 40 && i < 110 ? -Math.min(150, (i - 40) * 10, (110 - i) * 10) : x]);
    expect(sameTrip(a, R(drive(2, { path: detour })))).toBe(false);
    expect(sameTrip(a, R(drive(2, { path: L_PATH.map(([y, x]) => [x, y]).map(([y, x], i) => i <= 150 ? [0, i * 10] : [(i - 150) * 10, 1500]) })))).toBe(false);
    expect(sameTrip(R(drive(1, { path: LOOP })), R(drive(2, { path: LOOP })))).toBe(true);
    expect(sameTrip(R(drive(1, { path: LOOP })), R(drive(2, { path: [...LOOP].reverse() })))).toBe(false);
  });
  it('will not read short, holed or motionless tracks', () => {
    expect(R(drive(1, { path: L_PATH.slice(0, 90) }))).toBe(null);
    const d = drive(1); d.samples = d.samples.filter((_, i) => i < 100 || i > 150);
    expect(R(d)).toBe(null);
    expect(R(drive(1, { samples: [] }))).toBe(null);
  });
});

describe('the number', () => {
  it('ignores speed, and extra sensors', () => {
    const base = pedalSmoothness(drive(1, { rough: () => 0.4 }).samples);
    expect(pedalSmoothness(drive(1, { rough: () => 0.4, rr: 9 }).samples)).toBe(base);
    const slow = drive(1, { rough: () => 0.4 }).samples.map(s => ({ ...s, speed: 5 }));
    expect(pedalSmoothness(slow)).toBe(base);
  });
});

describe('racing', () => {
  const rough = () => 0.8, smooth = () => 0.1;
  it('races the smoothest earlier run, not the latest', () => {
    const runs = advanceRuns([], [drive(1, { rough: smooth }), drive(2, { rough }), drive(3, { rough: () => 0.5 })]);
    const [trip] = repeatTrips(runs);
    expect(trip.cmp.t).toBe(1 * DAY);
    expect(trip.runs).toHaveLength(3);
    expect(trip.best.t).toBe(1 * DAY);
    expect(raceResult(trip.latest, trip.cmp)).toBe('behind');
  });
  it('finds where it was lost', () => {
    const runs = advanceRuns([], [drive(1, { rough: smooth }), drive(2, { rough: i => i < 150 ? 1.2 : 0.1 })]);
    const sw = biggestSwings(repeatTrips(runs)[0].cmp);
    expect(sw.loss).toBe(0);
    expect(sw.gain).toBe(null);
  });
  it('a smoother run is a record, and the recap says so without time or speed', () => {
    const ds = [drive(1, { rough }), drive(2, { rough: smooth })], runs = advanceRuns([], ds);
    const line = ghostRecapLine(runs, ds[1]);
    expect(line.kind).toBe('record');
    expect(line.text).not.toMatch(/mph|min|sec|fast|time/i);
    expect(ghostRecapLine(runs, ds[0])).toBe(null);
  });
  it('never compares across scoring versions, and re-grades when it can', () => {
    const a = drive(1), b = drive(2), old = { ...R(a), v: RESCORE_VERSION - 1, sm: 100 };
    expect(repeatTrips(advanceRuns([old], [{ ...a, samples: [] }, b]))).toEqual([]);
    expect(repeatTrips(advanceRuns([old], [a, b]))[0].cmp.sm).toBe(R(a).sm);
  });
  it('keeps old runs after their track is shed, forgets deleted drives', () => {
    const a = drive(1), b = drive(2), runs = advanceRuns([], [a, b]);
    expect(advanceRuns(runs, [{ ...a, samples: [] }, b])).toHaveLength(2);
    expect(advanceRuns(runs, [a])).toHaveLength(1);
    expect(advanceRuns(runs, [b])).toHaveLength(1);      // the oldest one too
  });
  it('a drive restored late joins its trip and can become the ghost', () => {
    const best = drive(1, { rough: smooth }), b = drive(2, { rough }), c = drive(3, { rough });
    const [trip] = repeatTrips(advanceRuns(advanceRuns([], [b, c]), [best, b, c]));
    expect(trip.runs).toHaveLength(3);
    expect(trip.cmp.t).toBe(best.startTime);
  });
  it('still matches after a long wait at a light', () => {
    const d = drive(2), at = d.samples[120], wait = Array.from({ length: 150 }, (_, i) => ({ ...at, speed: 0.2, la: 0, lat: at.lat + (i % 2 ? 5 : -5) * M, t: at.t + i * 1000 }));
    d.samples = [...d.samples.slice(0, 120), ...wait, ...d.samples.slice(120).map(s => ({ ...s, t: s.t + 150000 }))];
    expect(sameTrip(R(drive(1)), R(d))).toBe(true);
  });
  it('stays quick and small with a long history', () => {
    const ds = Array.from({ length: 100 }, (_, i) => drive(i + 1)), t0 = performance.now(), runs = advanceRuns([], ds);
    repeatTrips(runs);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(runs).toHaveLength(60);
  });
  it('skips demo drives', () => expect(advanceRuns([], [drive(1, { simulated: true })])).toEqual([]));
});

describe('storage and names', () => {
  beforeEach(() => localStorage.clear());
  it('round-trips a packed path', () => {
    const runs = advanceRuns([], [drive(1)]);
    saveRuns(runs);
    expect(loadRuns()[0].path).toEqual(runs[0].path);
    localStorage.setItem('smoothaf.runs', '[{"t":1},null,5]');
    expect(loadRuns()).toEqual([]);
  });
  it('survives a dead street lookup', async () => {
    const [trip] = repeatTrips(advanceRuns([], [drive(1), drive(2)]));
    expect(await nameTrip(trip, { lookup: () => Promise.reject(new Error('x')) })).toEqual({ from: null, to: null, gain: null, loss: null });
  });
});
