import { MAPBOX_TOKEN } from '../constants.js';

/**
 * The base dark tiles for every Leaflet map in the app (recap, destination, boss).
 *
 * Mapbox's dark style when the build has a token (TestFlight does). The web build has none, and used to fall back to
 * CARTO, which now stamps "API KEY REQUIRED" across keyless tiles: the first thing a new driver saw after their demo
 * drive. OpenStreetMap's own tiles need no key, so the web uses those, darkened in CSS (.tiles-dark in review.css).
 * They're for light use, so give the web build a VITE_MAPBOX_TOKEN before traffic grows.
 *
 * `L` is the Leaflet global loaded from the CDN <script>, same as everywhere the
 * maps are built; this is only ever called at render time, after it exists.
 */
export function baseTiles(token = MAPBOX_TOKEN){
  if (token){
    return L.tileLayer(
      `https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/512/{z}/{x}/{y}@2x?access_token=${token}`,
      { maxZoom: 20, tileSize: 512, zoomOffset: -1, attribution: '&copy; Mapbox &copy; OpenStreetMap' },
    );
  }
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 20, maxNativeZoom: 19, className: 'tiles-dark',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  });
}
