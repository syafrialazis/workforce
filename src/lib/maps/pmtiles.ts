import {
  addProtocol,
  setWorkerUrl,
  Map,
  NavigationControl,
  AttributionControl,
  type StyleSpecification,
} from 'maplibre-gl';
import { PMTiles, Protocol } from 'pmtiles';
import type { MapConfig } from './config';

export { Marker } from 'maplibre-gl';

// This client-only module is loaded once, even with multiple maps.
setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href);
const protocol = new Protocol();
addProtocol('pmtiles', protocol.tile);

export async function loadStyle(config: MapConfig, signal: AbortSignal) {
  const url = new URL(config.MAP_STYLE_URL, location.origin);
  const archive = new URL(config.MAP_ARCHIVE_URL, location.origin);
  const response = await fetch(url, { signal, redirect: 'error', credentials: 'omit' });
  if (!response.ok) throw Error('Map style unavailable');
  const { layers } = await response.json();
  if (!Array.isArray(layers)) throw Error('Invalid map layers');
  signal.throwIfAborted();
  // A failed header request can remain cached on the previous reader.
  protocol.add(new PMTiles(archive.href));
  // Only layers come from the style. URLs and mandatory credit stay under application control.
  const style: StyleSpecification = {
    version: 8,
    layers,
    sources: { basemap: { type: 'vector', url: 'pmtiles://' + archive.href } },
    glyphs:
      (config.MAP_GLYPHS_BASE_URL
        ? new URL(config.MAP_GLYPHS_BASE_URL, location.origin)
        : new URL('../glyphs/', url)
      ).href + '{fontstack}/{range}.pbf',
    sprite: (config.MAP_SPRITE_URL
      ? new URL(config.MAP_SPRITE_URL, location.origin)
      : new URL('../sprites/light', url)
    ).href,
  };
  return style;
}

export function createMap(container: HTMLDivElement, c: MapConfig, style: StyleSpecification) {
  const map = new Map({
    container,
    style,
    center: [c.MAP_CENTER_LONGITUDE, c.MAP_CENTER_LATITUDE],
    zoom: c.MAP_DEFAULT_ZOOM,
    maxBounds: [
      [c.MAP_BOUNDS_WEST, c.MAP_BOUNDS_SOUTH],
      [c.MAP_BOUNDS_EAST, c.MAP_BOUNDS_NORTH],
    ],
    maxZoom: 19,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    scrollZoom: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new NavigationControl({ showCompass: false }));
  map.addControl(
    new AttributionControl({
      compact: false,
      customAttribution: [
        c.MAP_ATTRIBUTION,
        '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>',
      ],
    }),
  );
  return map;
}
