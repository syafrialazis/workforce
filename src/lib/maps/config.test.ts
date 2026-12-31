import { expect, it, vi } from 'vitest';
import { parseMapConfig } from './config';

it('defaults to local Jakarta assets and excludes unrelated environment values', () => {
  const config = parseMapConfig({ DATABASE_URL: 'private' });
  expect(config).toMatchObject({
    MAP_ARCHIVE_URL: '/maps/archives/jakarta-20261217.pmtiles',
    MAP_STYLE_URL: '/maps/styles/jakarta.json',
    MAP_DEFAULT_ZOOM: 10,
  });
  expect(config).not.toHaveProperty('DATABASE_URL');
});

it('allows disabled maps and HTTPS hosting with custom bounds', () => {
  expect(parseMapConfig({ MAP_ENABLED: 'false', MAP_STYLE_URL: '' })).toBeNull();
  const url = 'https://maps.example.org/styles/local.json';
  expect(
    parseMapConfig({
      MAP_STYLE_URL: url,
      MAP_CENTER_LATITUDE: '0',
      MAP_BOUNDS_NORTH: '1',
      MAP_DEFAULT_ZOOM: '19',
    }),
  ).toMatchObject({ MAP_STYLE_URL: url, MAP_CENTER_LATITUDE: 0, MAP_DEFAULT_ZOOM: 19 });
});

it.each([
  ['MAP_ENABLED', 'yes'],
  ['MAP_ENABLED', ''],
  ['MAP_DEFAULT_ZOOM', '1e1'],
  ['MAP_CENTER_LATITUDE', '0x10'],
  ['MAP_STYLE_URL', '/maps/../private'],
  ['MAP_ARCHIVE_URL', '/maps/%2E%2e/style'],
  ['MAP_STYLE_URL', 'https:///maps.example.org/style'],
  ['MAP_GLYPHS_BASE_URL', ''],
  ['MAP_GLYPHS_BASE_URL', '/fonts/%2fother'],
  ['MAP_GLYPHS_BASE_URL', 'file:///fonts'],
  ['MAP_SPRITE_URL', 'https://['],
  ['MAP_SPRITE_URL', '/sprites/'],
  ['MAP_SPRITE_URL', '/sprites/light.json'],
  ['MAP_SPRITE_URL', '/sprites/light?secret=private'],
  ['MAP_STYLE_URL', '//external.example/style'],
  ['MAP_STYLE_URL', 'javascript:alert(1)'],
  ['MAP_ARCHIVE_URL', 'https://user:secret@example.org/archive'],
  ['MAP_ARCHIVE_URL', '/\\example.org'],
  ['MAP_ATTRIBUTION', '<img>'],
  ['MAP_CENTER_LONGITUDE', '181'],
  ['MAP_BOUNDS_NORTH', '-7'],
  ['MAP_BOUNDS_WEST', '107'],
  ['MAP_DEFAULT_ZOOM', '20'],
  ['MAP_DEFAULT_ZOOM', ''],
] as const)('disables invalid setting %s = %s', (key, value) => {
  using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(parseMapConfig({ [key]: value })).toBeNull();
  expect(diagnostic).toHaveBeenCalledOnce();
  expect(JSON.stringify(diagnostic.mock.calls)).not.toMatch(/private|user:secret/);
});

it('normalizes glyph directories, keeps decimal zoom and excludes private settings', () => {
  const result = parseMapConfig({
    MAP_GLYPHS_BASE_URL: '/fonts',
    MAP_SPRITE_URL: '/icons/day',
    MAP_DEFAULT_ZOOM: '10.5',
    SMTP_PASSWORD: 'private',
    EVIDENCE_ROOT: 'private',
    NEXTAUTH_SECRET: 'private',
    MAP_SECRET: 'private',
  });
  expect(result).toMatchObject({
    MAP_GLYPHS_BASE_URL: '/fonts/',
    MAP_SPRITE_URL: '/icons/day',
    MAP_DEFAULT_ZOOM: 10.5,
  });
  expect(JSON.stringify(result)).not.toContain('private');
});
