import { it, expect } from 'vitest';
import { navigationFor, breadcrumbs } from './navigation';
it('shows only review destinations to reviewers', () => {
  const groups = navigationFor('REVIEWER');
  expect(groups.map((group) => group.label)).toEqual(['Workspace']);
  const entries = groups[0]!.items;
  expect(entries.map((item) => item.href)).toEqual(['/available-reviews', '/my-reviews']);
  expect(entries.map((item) => item.title)).toEqual(['Available Reviews', 'My Reviews']);
  for (const item of entries) expect(breadcrumbs(item.href)).toEqual([item]);
});
it('uses worker destinations in the sidebar and breadcrumbs', () => {
  const groups = navigationFor('WORKER');
  expect(groups.map((group) => group.label)).toEqual(['Workspace']);
  const entries = groups[0]!.items;
  expect(entries.map((item) => item.href)).toEqual(['/available-work', '/my-work']);
  for (const item of entries) expect(breadcrumbs(item.href)).toEqual([item]);
});
it('uses the same destinations for administrator navigation and breadcrumbs', () => {
  const groups = navigationFor('ADMIN');
  expect(groups.map((group) => group.label)).toEqual(['Workspace', 'Administration']);
  expect(groups[1]!.items.map((item) => item.title)).toEqual(['User Management']);
  const entries = groups.flatMap((group) => group.items);
  expect(entries.map((item) => item.href)).toEqual([
    '/dashboard/operations',
    '/work-orders',
    '/assignment-requests',
    '/templates',
    '/users',
  ]);
  expect(breadcrumbs('/work-orders')).toEqual([entries[1]]);
  expect(entries[1]?.title).toBe('Work Orders');
  expect(breadcrumbs('/assignment-requests')).toEqual([entries[2]]);
  expect(entries[2]?.title).toBe('Assignment Requests');
  expect(breadcrumbs('/templates')).toEqual([entries[3]]);
  expect(breadcrumbs('/templates/new').map((item) => item.title)).toEqual([
    'Work Order Templates',
    'Create template',
  ]);
  expect(breadcrumbs('/templates/example').map((item) => item.href)).toEqual([
    '/templates',
    '/templates/example',
  ]);
  expect(breadcrumbs('/dashboard/operations')).toEqual([entries[0]]);
  expect(breadcrumbs('/users')).toEqual([entries[4]]);
});
