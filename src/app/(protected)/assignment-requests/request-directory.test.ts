import { defaults, fromUrl, listUrl } from '@/lib/work-orders/request-directory';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Sheet } from '@/components/ui/sheet';
import { RequestDirectory, RequestDetails } from './request-directory';

vi.mock('./actions', () => ({}));
vi.mock('../work-orders/request-actions', () => ({}));
const zone = 'Asia/Jakarta';
const row = {
  id: 'r',
  type: 'REASSIGNMENT',
  role: 'WORKER',
  status: 'PENDING',
  assignmentId: 'a',
  requestedBy: { name: 'Requester' },
  requestedById: 'worker',
  requestedAt: new Date('2026-12-16T18:00:00Z'),
  nominatedUser: { name: 'Nominee' },
  nominatedUserId: 'nominee',
  reason: 'Shift <change>',
  replacementId: null,
  replacement: null,
  resolvedById: null,
  resolvedBy: null,
  resolvedAt: null,
  resolutionReason: null,
  workOrder: {
    id: 'o',
    title: 'Repair',
    referenceNumber: 'WO-202612-000001',
    cancelledAt: null,
    executionStatus: 'UNDER_REVIEW',
    revision: 4,
    assignedTo: { name: 'Current worker' },
    reviewer: { name: 'Current reviewer' },
  },
} as const;
it('shows administrator search, filters, localized dates and pagination', () => {
  const html = renderToStaticMarkup(
    createElement(RequestDirectory, { initial: { rows: [row], page: 1, total: 1 }, zone }),
  );
  for (const text of [
    'Assignment Requests',
    'Filter by role',
    'Filter by status',
    'Filter by request type',
    'Search requests',
    'Assignment request pagination',
    'Requester',
    'Nominee',
    '17 Dec 2026',
    'aria-sort="descending"',
    'aria-label="Columns"',
    'Sort requests by',
    '1–1 of 1 requests',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('Shift &lt;change&gt;');
});
it.each(['RELEASE', 'REASSIGNMENT'] as const)(
  'offers administrator decisions for pending %s',
  (type) => {
    const html = renderToStaticMarkup(
      createElement(
        Sheet,
        {},
        createElement(RequestDetails, { row: { ...row, type }, zone, changed: vi.fn() }),
      ),
    );
    for (const text of [
      'Current worker',
      'Current reviewer',
      'Under Review',
      'Shift &lt;change&gt;',
      'Reject request',
      type === 'RELEASE' ? 'Approve release' : 'Approve reassignment',
    ])
      expect(html).toContain(text);
    expect(html).not.toContain('Withdraw request');
  },
);
it('separates the approved outcome from current ownership and hides decisions', () => {
  const html = renderToStaticMarkup(
    createElement(
      Sheet,
      {},
      createElement(RequestDetails, {
        row: {
          ...row,
          status: 'APPROVED',
          resolvedAt: new Date(),
          resolvedBy: { name: 'Admin' },
          resolutionReason: 'Coverage arranged',
          replacement: { name: 'Replacement' },
        },
        zone,
        changed: vi.fn(),
      }),
    ),
  );
  for (const text of [
    'Assigned to Replacement',
    'Current worker',
    'Coverage arranged',
    'Resolved by Admin',
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(/Withdraw request|Approve reassignment|Reject request/);
});

it('retains directory choices without persisting search terms', () => {
  const filter = {
    ...defaults,
    page: 3,
    limit: 25,
    role: 'WORKER',
    status: 'all',
    type: 'RELEASE',
    sort: 'title',
    order: 'asc',
  } as const;
  const url = listUrl({ ...filter, search: 'private name' });
  expect(url).not.toContain('search');
  expect(fromUrl(Object.fromEntries(new URL(url, 'http://localhost').searchParams))).toEqual(
    filter,
  );
  expect(fromUrl({ sort: 'reason', page: '-1' })).toEqual(defaults);
  expect(fromUrl({ search: 'private name' })).toEqual(defaults);
});
