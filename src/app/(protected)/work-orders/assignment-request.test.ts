import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { RequestRecord } from './_components/my-requests';
import { RequestDialog } from './_components/assignment-request';

vi.mock('./request-actions', () => ({}));

const reference = 'WO-202612-000001';
const requestedAt = new Date('2026-12-16T18:00:00Z');
const row = {
  id: 'request',
  role: 'REVIEWER',
  type: 'REASSIGNMENT',
  status: 'PENDING',
  requestedAt,
  reason: 'Shift <change>',
  resolvedAt: null,
  resolutionReason: null,
  nominatedUser: { name: 'Proposed' },
  replacement: null,
  workOrder: { referenceNumber: reference },
} as const;
const props = { zone: 'Asia/Jakarta', changed: vi.fn() };

it.each(['RELEASE', 'REASSIGNMENT'] as const)('offers a contextual %s request', (type) => {
  const html = renderToStaticMarkup(
    createElement(RequestDialog, {
      action: { assignmentId: 'period', type, creationRequestId: 'key' },
      reference,
      changed: vi.fn(),
    }),
  );
  expect(html).toContain(type === 'RELEASE' ? 'Request release' : 'Request reassignment');
  expect(html).toContain('aria-haspopup="dialog"');
});

it('shows the original request with a local timestamp and a withdrawal control', () => {
  const html = renderToStaticMarkup(createElement(RequestRecord, { ...props, row }));
  for (const text of [
    reference,
    '17 Dec 2026',
    'Reviewer',
    'Reassignment',
    'Pending',
    'Shift &lt;change&gt;',
    'Nominated replacement: Proposed',
    'Withdraw request',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('href=');
});

it.each(['APPROVED', 'REJECTED', 'WITHDRAWN', 'INVALIDATED'] as const)(
  'keeps a %s outcome read-only',
  (status) => {
    const html = renderToStaticMarkup(
      createElement(RequestRecord, {
        ...props,
        row: {
          ...row,
          status,
          resolutionReason: 'Resolution <reason>',
          resolvedAt: requestedAt,
          replacement: status === 'APPROVED' ? { name: 'Actual' } : null,
        },
      }),
    );
    expect(html).toContain('Resolution &lt;reason&gt;');
    expect(html.includes('Assigned to Actual')).toBe(status === 'APPROVED');
    expect(html).not.toMatch(/Withdraw request|href=/);
  },
);
