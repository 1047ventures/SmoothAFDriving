import { describe, it, expect, beforeEach, vi } from 'vitest';
import { advanceBosses, bossPoints, bossRecapLine, findBoss, gradePass, hardBrakeSpots, nameBoss, settleBosses } from '../services/bosses.js';
import { bearing, angleDiff, passesThrough, cleanTrack } from '../services/track.js';
import { pickGameLine } from '../services/gameLine.js';
import { loadBosses, saveBosses } from '../services/storage.js';
import { EVENT_ERA_START } from '../services/improvement.js';
import { BOSS_BONUS } from '../constants.js';

// An invented straight road in the middle of nowhere, 10 m per fix.
const M = 1 / 111111, DAY = 86400000, T0 = EVENT_ERA_START + DAY;
const blank = () => ({ seen: [], spots: [], beaten: [], log: [], active: null });
function drive(day, { south = false, brakeAt = null, off = 0, tier = 3, upTo = 100, gap = null, ...rest } = {}){
  let samples = Array.from({ length: upTo }, (_, i) => ({ lat: (south ? 100 - i : i) * 10 * M, lon: off * M, t: i * 1000, speed: 10 }));
  if (gap) samples = samples.filter((_, i) => i < gap[0] || i > gap[1]);
  const at = brakeAt == null ? null : samples.reduce((b, s) => Math.abs(s.lat / M - brakeAt) < Math.abs(b.lat / M - brakeAt) ? s : b);
  return { startTime: T0 + day * DAY, score: 80, distanceMeters: 1000, simulated: false, samples,
    events: at ? [{ type: 'brake', tier, t: at.t, lat: at.lat, lon: at.lon }] : [], ...rest };
}
const now = T0 + 30 * DAY;
const found = () => advanceBosses(blank(), [1, 2, 3].map(d => drive(d, { brakeAt: 500 })), T0 + 4 * DAY);

describe('track', () => {
  it('reads directions', () => {
    expect(bearing({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(0);
    expect(bearing({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(90);
    expect(angleDiff(350, 10)).toBe(20);
  });
  it('proves a pass only with a real, same-way, continuous track', () => {
    const spot = { lat: 500 * M, lon: 0, h: 0 }, go = o => passesThrough(cleanTrack(drive(1, o).samples), spot);
    expect(go({})).toBe(true);
    expect(go({ south: true })).toBe(false);
    expect(go({ off: 40 })).toBe(false);
    expect(go({ gap: [44, 56] })).toBe(false);
    expect(go({ upTo: 51 })).toBe(false);      // parked at the spot
  });
});

describe('finding a boss', () => {
  it('needs three separate drives, same way', () => {
    expect(found().active.drives).toBe(3);
    expect(advanceBosses(blank(), [1, 2].map(d => drive(d, { brakeAt: 500 })), now).active).toBe(null);
    const mixed = [drive(1, { brakeAt: 500 }), drive(2, { brakeAt: 500 }), drive(3, { brakeAt: 500, south: true })];
    expect(advanceBosses(blank(), mixed, now).active).toBe(null);
  });
  it('counts drives, not brakes, and ignores mild ones and old ones', () => {
    const d = drive(1, { brakeAt: 500 }); d.events.push({ ...d.events[0] }, { ...d.events[0] });
    expect(advanceBosses(blank(), [d], now).active).toBe(null);
    expect(advanceBosses(blank(), [1, 2, 3].map(x => drive(x, { brakeAt: 500, tier: 1 })), now).active).toBe(null);
    expect(advanceBosses(blank(), [1, 2, 3].map(x => drive(x, { brakeAt: 500 })), now + 400 * DAY).active).toBe(null);
  });
  it('ignores demo drives and drives with no track', () => {
    const ds = [1, 2, 3].map(d => drive(d, { brakeAt: 500 }));
    expect(advanceBosses(blank(), ds.map(d => ({ ...d, simulated: true })), now).active).toBe(null);
    expect(advanceBosses(blank(), ds.map(d => ({ ...d, samples: [] })), now).seen).toEqual([]);
  });
  it('skips odd events instead of crashing', () => {
    const d = drive(1); d.events = [null, { type: 'brake' }, { type: 'brake', tier: 3, lat: NaN, lon: 0, t: 5 }];
    expect(hardBrakeSpots(d)).toEqual([]);
    expect(gradePass({ lat: 500 * M, lon: 0, h: 0 }, d)).toBe('clean');
  });
});

describe('fighting it', () => {
  it('beats it on three clean passes and pays once', () => {
    let st = found();
    for (const d of [5, 6]) st = advanceBosses(st, [drive(d)], T0 + d * DAY + 1);
    expect(st.active.passes).toHaveLength(2);
    st = advanceBosses(st, [drive(6), drive(7)], T0 + 7 * DAY + 1);
    expect(st.active).toBe(null);
    expect(bossPoints(st)).toBe(BOSS_BONUS);
    expect(bossRecapLine(st, { startTime: T0 + 7 * DAY }).kind).toBe('beaten');
    st = advanceBosses(st, [8, 9, 10].map(d => drive(d)), now);
    expect(bossPoints(st)).toBe(BOSS_BONUS);
  });
  it('a hard brake costs nothing; skipping the spot is nothing', () => {
    let st = advanceBosses(found(), [drive(5)], T0 + 6 * DAY);
    st = advanceBosses(st, [drive(7, { brakeAt: 480 })], T0 + 7 * DAY + 1);
    expect(st.active.passes).toHaveLength(1);
    expect(bossRecapLine(st, { startTime: T0 + 7 * DAY }).kind).toBe('miss');
    for (const o of [{ off: 400 }, { south: true }]){
      const s2 = advanceBosses(st, [drive(8, o)], T0 + 9 * DAY);
      expect(s2.active.passes).toHaveLength(1);
      expect(bossRecapLine(s2, { startTime: T0 + 8 * DAY })).toBe(null);
    }
  });
  it('never counts drives from before the boss was found', () => {
    const ds = [1, 2, 3].map(d => drive(d, { brakeAt: 500 })).concat([4, 5, 6].map(d => drive(d)));
    expect(advanceBosses(blank(), ds, now).active.passes).toHaveLength(0);
  });
  it('a beaten spot is retired, so braking hard there again pays nothing', () => {
    const st = found(), b = { ...st.active, at: T0 + 10 * DAY };
    expect(findBoss(st.spots, [b], now)).toBe(null);
    const again = [11, 12, 13].flatMap(d => hardBrakeSpots(drive(d, { brakeAt: 500 })));
    expect(findBoss([...st.spots, ...again], [b], now)).toBe(null);
    const later = [140, 141, 142].flatMap(d => hardBrakeSpots(drive(d, { brakeAt: 500 })));
    expect(findBoss(later, [b], T0 + 143 * DAY).drives).toBe(3);
  });
  it('forgets spots from deleted drives', () => {
    const ds = [1, 2].map(d => drive(d, { brakeAt: 500 }));
    const st = advanceBosses(blank(), ds, now);
    expect(advanceBosses(st, [ds[0]], now).spots).toHaveLength(1);
  });
});

describe('winning', () => {
  it('says beaten even when the same drive turns up a new boss', () => {
    let st = found();
    const all = [];
    for (const d of [5, 6, 7]){ all.push(drive(d, { brakeAt: 800 })); st = advanceBosses(st, all, T0 + d * DAY + 1); }
    expect(st.beaten).toHaveLength(1);
    expect(st.active.drives).toBe(3);
    expect(bossRecapLine(st, { startTime: T0 + 7 * DAY }).kind).toBe('beaten');
  });
});

describe('storage and naming', () => {
  beforeEach(() => localStorage.clear());
  it('survives corrupt state', () => {
    localStorage.setItem('smoothaf.bosses', '{"active":{"lat":1},"spots":5}');
    expect(loadBosses().active).toBe(null);
    expect(() => settleBosses([])).not.toThrow();
  });
  it('makes room on a full phone instead of losing a win', () => {
    localStorage.setItem('smoothaf.drives.v1', JSON.stringify([drive(2), drive(1)]));
    const real = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function(k, v){
      const others = ['smoothaf.drives.v1', 'smoothaf.bosses'].filter(x => x !== k).reduce((n, x) => n + (localStorage.getItem(x)?.length || 0), 0);
      if (others + v.length > 14000) throw new DOMException('full', 'QuotaExceededError');
      return real.call(this, k, v);
    });
    expect(saveBosses(found())).toBe(true);
    spy.mockRestore();
    const ds = JSON.parse(localStorage.getItem('smoothaf.drives.v1'));
    expect(ds[0].samples.length).toBeGreaterThan(0);
    expect(ds[1].samples).toEqual([]);
    expect(loadBosses().active).not.toBe(null);
  });
  it('keeps going when the street lookup is down', async () => {
    saveBosses(found());
    expect(await nameBoss({ lookup: () => Promise.reject(new Error('offline')) })).toBe(null);
    expect(loadBosses().active).not.toBe(null);
    expect(await nameBoss({ lookup: async () => 'Test Street' })).toBe('Test Street');
    expect(loadBosses().active.name).toBe('Test Street');
  });
});

describe('one game line', () => {
  it('shows the most interesting, or nothing', () => {
    expect(pickGameLine([null, null])).toBe(null);
    const drill = { game: 'drill', kind: 'passed' }, boss = { game: 'boss', kind: 'beaten' }, miss = { game: 'boss', kind: 'miss' };
    expect(pickGameLine([drill, boss])).toBe(boss);
    expect(pickGameLine([miss, drill])).toBe(drill);
  });
});
