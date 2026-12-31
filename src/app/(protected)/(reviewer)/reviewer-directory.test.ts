import { parseMapConfig } from '@/lib/maps/config';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { availableReviewsSchema, myReviewsSchema } from '@/lib/work-orders/validation';
import { ReviewerDirectory } from './_components/reviewer-directory';
import { ReviewSummary, SubmittedForm } from './_components/reviewer-details';

vi.mock('../work-orders/request-actions', () => ({}));
vi.mock('./actions', () => ({
  loadSubmission: vi.fn(),
  claim: vi.fn(),
  fetchAvailable: vi.fn(),
  fetchMine: vi.fn(),
  inspectAvailable: vi.fn(),
  inspectMine: vi.fn(),
}));
const zone = 'Asia/Jakarta';
const row = {
  id: 'test',
  referenceNumber: 'WO-202612-000001',
  title: 'Inspect <panel>',
  revision: 3,
  location: 'Depot',
  priority: 'HIGH' as const,
  dueDate: '2026-12-31',
  assignedName: 'Worker A',
  pendingRequest: 'REASSIGNMENT' as const,
  templateName: 'Inspection',
  version: 2,
  submissionNumber: 1,
  submittedAt: new Date('2026-12-16T18:00:00Z'),
  executionStatus: 'AWAITING_REVIEW' as const,
};
function render(view: 'mine' | 'available', empty = false, search = '') {
  const mine = view === 'mine';
  const rows = mine
    ? [
        { ...row, executionStatus: 'UNDER_REVIEW' as const },
        { ...row, id: 'again', executionStatus: 'UNDER_REVIEW' as const, submissionNumber: 2 },
        { ...row, id: 'waiting', executionStatus: 'REVISION_REQUESTED' as const },
      ]
    : [row];
  return renderToStaticMarkup(
    createElement(ReviewerDirectory, {
      view,
      zone,
      filters: (mine ? myReviewsSchema : availableReviewsSchema).parse({ search }),
      initial: {
        page: 1,
        rows: empty ? [] : rows,
        total: empty ? 0 : rows.length,
        workload: { active: 2, recommended: 1 },
      },
    }),
  );
}

it('offers claims only on available reviews and keeps worker controls private', () => {
  const pool = render('available');
  const mine = render('mine');
  for (const html of [pool, mine]) {
    for (const label of [
      'Search reviews',
      'Filter by priority',
      'Sort reviews by',
      'Sort ascending',
      'aria-sort="descending"',
      'Review pagination',
      'Inspect &lt;panel&gt;',
      'Worker A',
      '17 Dec 2026',
      '31 Dec 2026',
      '2 active reviews',
      'Above recommendation',
      'Refresh',
    ])
      expect(html).toContain(label);
    expect(html).not.toMatch(/Nearest first|Filter by distance|Download|Start Work|Save Draft/);
  }
  expect(pool).toContain('Available Reviews');
  expect(pool).not.toMatch(/My Requests|Reassignment pending/);
  expect(mine).toContain('My Requests');
  expect(mine).toContain('Reassignment pending');
  expect(pool).toContain('Claim review for WO-202612-000001');
  expect(mine).not.toContain('Claim review');
  expect(pool).not.toContain('Filter by review status');
  for (const label of [
    'My Reviews',
    'Filter by review status',
    'Under Review',
    'Awaiting Worker Revision',
    'Resubmitted',
    'Submission #2',
  ])
    expect(mine).toContain(label);
});

it('distinguishes empty queues and filtered results', () => {
  expect(render('available', true)).toContain('No submissions are awaiting review');
  expect(render('mine', true)).toContain('href="/available-reviews"');
  const filtered = render('mine', true, 'missing');
  expect(filtered).toContain('Clear filters');
  expect(filtered).toContain('No reviews match');
});

function renderSubmission(
  editable: boolean,
  decision: 'APPROVE' | 'REQUEST_REVISION' | null = null,
) {
  return renderToStaticMarkup(
    createElement(SubmittedForm, {
      zone,
      editor: editable
        ? {
            values: {
              fieldComments: { photo: 'Confirm the label' },
              remarks: 'Private notes',
              decision,
            },
            busy: false,
            change: vi.fn(),
          }
        : undefined,
      submission: {
        id: 'order',
        number: 2,
        submittedAt: row.submittedAt,
        responses: {
          reading: '<meter>',
          safe: false,
          choice: 'ok',
          status: 'ok',
          details: 'Notes',
        },
        templateVersion: {
          version: 1,
          name: 'Inspection',
          definition: {
            schemaVersion: 1,
            fields: [
              { type: 'input', id: 'reading', label: 'Reading', required: true },
              { type: 'textarea', id: 'details', label: 'Details', required: false },
              { type: 'checkbox', id: 'safe', label: 'Safe', required: false },
              {
                type: 'radio',
                id: 'choice',
                label: 'Choice',
                required: false,
                options: [{ id: 'ok', label: 'Good' }],
              },
              {
                type: 'select',
                id: 'status',
                label: 'Status',
                required: false,
                options: [{ id: 'ok', label: 'Operational' }],
              },
              {
                type: 'file',
                id: 'photo',
                label: 'Photo',
                required: false,
                allowedTypes: ['png'],
                maxSizeBytes: 100,
              },
            ],
          },
        },
        evidence: [
          {
            id: 'image',
            fieldId: 'photo',
            mediaType: 'image/png',
            sizeBytes: 55,
            originalName: 'photo.png',
            uploadedAt: row.submittedAt,
          },
        ],
      },
    }),
  );
}

it.each([null, 'APPROVE', 'REQUEST_REVISION'] as const)(
  'marks submission requirements for decision %s',
  (decision) => {
    const html = renderSubmission(true, decision);
    const revision = decision === 'REQUEST_REVISION';
    expect(html).not.toMatch(/\(optional\)|\(required to submit\)|\(revision reason required\)/);
    expect(html).toMatch(/Proposed decision<span[^>]*text-red-700[^>]*> \*<\/span>/);
    expect(html).toMatch(/<button(?=[^>]*id="review-decision")(?=[^>]*aria-required="true")/);
    expect(html.includes('Overall remarks<span')).toBe(revision);
    expect(html).toContain('id="review-remarks" aria-required="' + revision + '"');
  },
);

it('allows reviewer comments on all six field types without worker controls', () => {
  const html = renderSubmission(true);
  for (const field of ['reading', 'details', 'safe', 'choice', 'status', 'photo']) {
    expect(html).toContain('id="comment-' + field + '"');
  }
  for (const label of [
    'Confirm the label',
    'Private notes',
    'Proposed decision',
    'Overall remarks',
    'Preview',
    'Download',
  ])
    expect(html).toContain(label);
  expect(html).not.toMatch(/<input|Replace file|Remove saved file|Submit Review/);
});

it('renders submitted values and protected file links without edit controls', () => {
  const html = renderSubmission(false);
  for (const value of [
    '&lt;meter&gt;',
    'Notes',
    '>No<',
    'Good',
    'Operational',
    'Preview',
    'Download',
    '/api/work-orders/order/submissions/2/evidence/photo?file=image',
  ])
    expect(html).toContain(value);
  expect(html).not.toMatch(/<input|<textarea|<select|Replace file|Remove saved file|Save Draft/);
});

it('offers a read-only map only for complete coordinates with maps enabled', () => {
  const order = {
    ...row,
    instructions: null,
    targetAsset: null,
    reviewerClaimedAt: null,
    startedAt: null,
    latitude: -6.2,
    longitude: 106.82,
  };
  const renderMap = (point: Partial<typeof order>, mapConfig = parseMapConfig({})) =>
    renderToStaticMarkup(
      createElement(ReviewSummary, { order: { ...order, ...point }, zone, mapConfig }),
    );
  expect(renderMap({})).toContain('View map');
  expect(renderMap({})).toContain('-6.200000, 106.820000');
  expect(renderMap({ longitude: undefined })).not.toMatch(/Coordinates|View map/);
  expect(renderMap({}, null)).not.toContain('View map');
});
it('renders only metadata in the read-only summary', () => {
  const order = {
    ...row,
    instructions: 'Check <valve>',
    latitude: null,
    longitude: null,
    targetAsset: 'Pump',
    reviewerClaimedAt: null,
    startedAt: null,
    responses: 'private-answer',
    evidence: 'private-photo',
  };
  const html = renderToStaticMarkup(createElement(ReviewSummary, { order, zone }));
  for (const label of [
    'Awaiting Review',
    'Check &lt;valve&gt;',
    'Inspection · Version 2',
    'Pump',
    '17 Dec 2026',
    'Worker A',
  ])
    expect(html).toContain(label);
  expect(html).not.toMatch(/private-|Review claimed on|<button|<input/);
});
