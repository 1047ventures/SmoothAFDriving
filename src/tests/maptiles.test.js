import { describe, it, expect, beforeEach } from 'vitest';
import { baseTiles } from '../utils/maptiles.js';

describe('base map tiles', () => {
  beforeEach(() => { globalThis.L = { tileLayer: (url, options) => ({ url, options }) }; });

  it('uses Mapbox when the build has a token', () => {
    expect(baseTiles('pk.x').url).toContain('api.mapbox.com');
  });

  it('falls back to tiles that need no key, darkened to match the app', () => {
    const t = baseTiles('');
    expect(t.url).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
    expect(t.options.className).toBe('tiles-dark');
    expect(t.options.attribution).toContain('OpenStreetMap');
  });
});
