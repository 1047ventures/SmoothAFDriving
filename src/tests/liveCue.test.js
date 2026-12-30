import { describe, it, expect } from 'vitest';
import { liveCue, CUES, CUE_WINDOW_MS } from '../services/liveCue.js';

// 1 Hz samples from a list of speeds (m/s); `la` is the real change in speed.
function drive(speeds, extra = {}){
  const samples = speeds.map((speed, i) => ({
    t: i * 1000, speed, la: i ? speed - speeds[i - 1] : 0,
    lat: 39.7 + i * 1e-4, lon: -105, ...extra,
  }));
  return { samples, events: [], durationMs: samples.length * 1000, distanceMeters: speeds.reduce((a, b) => a + b, 0) };
}
const cruise = n => Array(n).fill(15);
const slamStop = [15, 15, 15, 15, 11, 7, 3, 0, 0, 0];
const rollAway = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const surge = n => Array.from({ length: n }, (_, i) => 12 + (i % 4 < 2 ? 0 : 5));

describe('liveCue', () => {
  it('says nothing before there is enough driving to judge', () => {
    expect(liveCue(null)).toBe('');
    expect(liveCue(drive([]))).toBe('');
    expect(liveCue(drive(surge(20)))).toBe('');
    expect(liveCue(drive(Array(300).fill(0)))).toBe('');
  });

  it('praises a steady cruise', () => {
    expect(liveCue(drive(cruise(120)))).toBe(CUES.smooth);
  });

  it('asks for softer pedals when the speed keeps surging', () => {
    expect(liveCue(drive(surge(120)))).toBe(CUES.pedals);
  });

  it('asks for earlier braking after sharp stops', () => {
    const d = drive([...cruise(60), ...slamStop, ...rollAway, ...cruise(40)]);
    expect(liveCue(d)).toBe(CUES.brake);
  });

  it('lets go of a sharp stop once it is out of the window', () => {
    const d = drive([...cruise(60), ...slamStop, ...rollAway, ...cruise(CUE_WINDOW_MS / 1000 + 5)]);
    expect(liveCue(d)).toBe(CUES.smooth);
  });

  it('does not blame the driver for a rough road', () => {
    expect(liveCue(drive(cruise(120), { rr: 50 }))).toBe(CUES.smooth);
  });
});
