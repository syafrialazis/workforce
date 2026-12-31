import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { parseMapConfig } from '@/lib/maps/config';
import { CoordinateMap } from './coordinate-map';

const config = parseMapConfig({})!;

it('offers an unpadded map action without submitting the form or mounting a map', () => {
  const onSelect = vi.fn();
  const html = renderToStaticMarkup(createElement(CoordinateMap, { config, onSelect }));
  expect(html).toContain('Select on map');
  expect(html).toContain('type="button"');
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain('p-0');
  expect(html).toContain('text-primary');
  expect(html).not.toContain('Loading map');
  expect(onSelect).not.toHaveBeenCalled();
});

it('handles comma decimals, exact coverage limits and points outside the map independently of saving', () => {
  const render = (latitude: string | number, longitude: number) =>
    renderToStaticMarkup(
      createElement(CoordinateMap, { config, latitude, longitude, onSelect: vi.fn() }),
    );
  expect(render('-6,2', 106.82)).toContain('Select on map');
  expect(render(config.MAP_BOUNDS_NORTH, config.MAP_BOUNDS_EAST)).toContain('Select on map');
  expect(render(config.MAP_BOUNDS_SOUTH, config.MAP_BOUNDS_WEST)).toContain('Select on map');
  expect(render(-6.2, 107)).toContain('You can still save');
  expect(render(-7, 106.82)).toContain('Outside the installed map area');
});
