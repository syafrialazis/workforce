import { expect, it } from 'vitest';
import { distanceLabel, haversine } from './distance';

it.each([
  [0, 0, 0, 0, 0],
  [0, 0, 0, 1, 111195.08],
  [-1, 0, 1, 0, 222390.16],
  [0, -1, 0, 1, 222390.16],
  [0, 179, 0, -179, 222390.16],
  [90, 0, 90, 130, 0],
  [0, 0, 0, 0.000001, 0.111],
  [0, 0, 0, 179.99999999, 20015114.44],
])(
  'measures straight-line distances symmetrically (%s,%s to %s,%s)',
  (lat, lon, y, x, expected) => {
    const a = { latitude: lat, longitude: lon },
      b = { latitude: y, longitude: x };
    expect(haversine(a, b)).toBeCloseTo(expected, 1);
    expect(haversine(a, b)).toBe(haversine(b, a));
  },
);
it('distinguishes zero from unavailable distances and rounds for display', () => {
  expect(distanceLabel(0)).toBe('0 m');
  expect(distanceLabel(null)).toBe('Distance unavailable');
  expect(distanceLabel(1250)).toBe('1.3 km');
});
