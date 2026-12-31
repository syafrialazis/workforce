import { afterEach, expect, it, vi } from 'vitest';
import { parseMapConfig } from './config';
import { loadStyle } from './pmtiles';

vi.mock('maplibre-gl', () => ({ setWorkerUrl: vi.fn(), addProtocol: vi.fn(), Marker: class {} }));
vi.mock('pmtiles', () => ({
  Protocol: class {
    add = vi.fn();
  },
  PMTiles: class {},
}));
afterEach(() => vi.unstubAllGlobals());

it('derives assets from the style unless explicitly hosted elsewhere', async () => {
  vi.stubGlobal('location', { origin: 'https://app.example.org' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ layers: [], sprite: 'ignored' })),
  );
  const style = (settings: Record<string, string>) =>
    loadStyle(parseMapConfig(settings)!, new AbortController().signal);
  const defaults = await style({});
  expect(defaults.sprite).toBe('https://app.example.org/maps/sprites/light');
  expect(defaults.glyphs).toBe('https://app.example.org/maps/glyphs/{fontstack}/{range}.pbf');
  const remote = { MAP_STYLE_URL: 'https://maps.example.org/site/styles/map.json' };
  expect((await style(remote)).sprite).toBe('https://maps.example.org/site/sprites/light');
  const custom = await style({
    ...remote,
    MAP_ARCHIVE_URL: '/tiles/site.pmtiles',
    MAP_GLYPHS_BASE_URL: '/fonts',
    MAP_SPRITE_URL: 'https://assets.example.org/icons/day',
  });
  expect(custom.sprite).toBe('https://assets.example.org/icons/day');
  expect(custom.glyphs).toBe('https://app.example.org/fonts/{fontstack}/{range}.pbf');
  expect(custom.sources.basemap).toMatchObject({
    url: 'pmtiles://https://app.example.org/tiles/site.pmtiles',
  });
});
