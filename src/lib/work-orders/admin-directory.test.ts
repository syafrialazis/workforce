import { it, expect } from 'vitest';
import { calendarDate, elapsed } from '@/lib/date';
import { adminFilters, adminUrl } from './admin-directory';
it('keeps detail ids separate from sorting and rejects unsupported inputs', () => {
  const filters = adminFilters({
    order: 'bad',
    direction: 'asc',
    sort: 'dueDate',
    status: 'UPCOMING',
    page: '2',
  });
  expect(adminUrl(filters)).toBe('/work-orders?status=UPCOMING&sort=dueDate&direction=asc&page=2');
  expect(adminFilters({ sort: 'availableSince' }).sort).toBe('createdAt');
  for (const status of ['constructor', 'INVALID', ['ACTIVE']])
    expect(adminFilters({ status }).status).toBe('all');
});
it('uses the configured calendar day and elapsed minutes', () => {
  const now = new Date('2026-12-31T17:00:00Z');
  expect(calendarDate(now, 'Asia/Jakarta')).toBe('2027-01-01');
  expect(calendarDate(new Date(+now - 1), 'Asia/Jakarta')).toBe('2026-12-31');
  expect(calendarDate(now, 'UTC')).toBe('2026-12-31');
  expect(elapsed(null, now)).toBe('Unknown');
  expect(elapsed(new Date(+now + 1), now)).toBe('Unknown');
  expect(elapsed(new Date(+now - 90000000), now)).toBe('1d 1h');
});
