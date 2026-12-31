import { expect, it } from 'vitest';
import { latitude, longitude } from './coordinates';

it('normalizes numeric selections and manual decimal input identically', () => {
  expect(latitude.parse(-6.1234567)).toBe(-6.123457);
  expect(latitude.parse(' -6,1234567 ')).toBe(latitude.parse(-6.1234567));
  expect(longitude.parse(106.8123454)).toBe(106.812345);
  expect(longitude.parse('106.8123454')).toBe(longitude.parse(106.8123454));
  expect(latitude.parse(-0.0000001)).toBe(0);
});

it('accepts global limits and rejects out-of-range values before rounding', () => {
  for (const sign of [-1, 1]) {
    expect(latitude.parse(sign * 90)).toBe(sign * 90);
    expect(longitude.parse(sign * 180)).toBe(sign * 180);
    expect(latitude.safeParse(sign * 90.0000001).success).toBe(false);
    expect(longitude.safeParse(sign * 180.0000001).success).toBe(false);
  }
});
