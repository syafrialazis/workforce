import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { listSchema } from '@/lib/work-orders/validation';
import { parseMapConfig } from '@/lib/maps/config';
import { WorkOrderTable } from './_components/work-order-table';
import { DetailsBody } from './_components/work-order-details-sheet';
import { SubmissionBody } from './_components/submission-history';

vi.mock('./actions', () => ({ fetchWorkOrders: vi.fn(), fetchWorkOrder: vi.fn() }));
vi.mock('../templates/actions', () => ({ fetchVersion: vi.fn() }));
vi.mock('../assignment-requests/actions', () => ({}));
// Render portal menu contents inline to check the actions available for each row.
vi.mock('@/components/ui/dropdown-menu', () => {
  const inline = ({ children }: { children: ReactNode }) => children;
  return {
    DropdownMenu: inline,
    DropdownMenuTrigger: inline,
    DropdownMenuContent: inline,
    DropdownMenuItem: inline,
  };
});
const zone = 'Asia/Jakarta';
const createdAt = new Date('2026-12-16T18:00:00Z');
const row = {
  canPublish: false,
  id: 'id',
  cancelledAt: null,
  referenceNumber: 'WO-202612-000001',
  title: 'Pump <inspection>',
  priority: 'URGENT',
  status: 'PUBLISHED',
  revision: 1,
  createdAt,
  firstPublishedAt: createdAt,
  assignedName: null,
  previouslyAssigned: false,
  executionStatus: null,
  dueDate: '2026-12-31',
  templateVersionId: 'v1',
  templateName: 'Pump inspection',
  version: 1,
} as const;
const filters = listSchema.parse({});
it.each([true, false])(
  'enables page and row selection only for eligible drafts (%s)',
  (canPublish) => {
    const html = renderToStaticMarkup(
      createElement(WorkOrderTable, {
        initial: {
          rows: [{ ...row, status: 'DRAFT', firstPublishedAt: null, canPublish }],
          page: 1,
          total: 1,
        },
        filters,
        zone,
      }),
    );
    const checkboxes = html.match(/<button[^>]*role="checkbox"[^>]*>/g) ?? [];
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).toContain('Select all eligible work orders on this page');
    expect(checkboxes[1]).toContain('Select ' + row.referenceNumber);
    for (const button of checkboxes) expect(button.includes('disabled=')).toBe(!canPublish);
    expect(html).not.toContain('Publish selected');
  },
);
it.each([
  [null, 'Assigned', 'bg-blue-50 text-blue-700'],
  ['EN_ROUTE', 'En Route', 'bg-cyan-50 text-cyan-700'],
  ['IN_PROGRESS', 'In Progress', 'bg-indigo-50 text-indigo-700'],
  ['AWAITING_REVIEW', 'Awaiting Review', 'bg-amber-50 text-amber-800'],
  ['UNDER_REVIEW', 'Under Review', 'bg-purple-50 text-purple-700'],
  ['REVISION_REQUESTED', 'Revision Requested', 'bg-orange-50 text-orange-700'],
  ['COMPLETED', 'Completed', 'bg-emerald-50 text-emerald-700'],
] as const)(
  'shows %s on desktop and mobile for assigned orders',
  (executionStatus, label, colors) => {
    const html = renderToStaticMarkup(
      createElement(WorkOrderTable, {
        initial: { rows: [{ ...row, assignedName: 'Alex', executionStatus }], page: 1, total: 1 },
        filters,
        zone,
      }),
    );
    expect(html.match(new RegExp(colors + '[^"]*">' + label + '</span>', 'g'))).toHaveLength(2);
    expect(
      html.match(/data-variant="outline"[^>]*bg-white text-slate-700[^>]*>Published<\/span>/g),
    ).toHaveLength(2);
  },
);

it('keeps a vacant order under review visible without offering unpublication', () => {
  const html = renderToStaticMarkup(
    createElement(WorkOrderTable, {
      initial: {
        rows: [{ ...row, previouslyAssigned: true, executionStatus: 'UNDER_REVIEW' }],
        page: 1,
        total: 1,
      },
      filters,
      zone,
    }),
  );
  expect(html).toContain('Under Review');
  expect(html).toContain('Unassigned');
  expect(html).not.toContain('Unpublish');
});

it('identifies assigned work without offering unpublication', () => {
  const html = renderToStaticMarkup(
    createElement(WorkOrderTable, {
      initial: { rows: [{ ...row, assignedName: 'Alex' }], page: 1, total: 1 },
      filters,
      zone,
    }),
  );
  expect(html).toContain('Assigned to Alex');
  expect(html).toContain('Amend work order');
  expect(html).toContain('Assignee');
  expect(html).toContain('>Alex</td>');
  expect(html).not.toContain('Unpublish');
});
it('offers draft creation with accessible directory controls and localized dates', () => {
  const html = renderToStaticMarkup(
    createElement(WorkOrderTable, { initial: { rows: [row], page: 1, total: 1 }, filters, zone }),
  );
  for (const value of [
    'Create work order',
    'Export work orders',
    'Search work orders',
    'Filter by priority',
    'Filter by status',
    'Work order pagination',
    'aria-sort="descending"',
    'Actions for ' + row.referenceNumber,
    'Pump &lt;inspection&gt;',
    'Urgent',
    'Published',
    '31 Dec 2026',
    '17 Dec 2026',
  ])
    expect(html).toContain(value);
  expect(html).toMatch(/Pump inspection\s*<span[^>]*data-slot="badge"[^>]*>v1<\/span>/);
  expect(html).toContain('Unpublish');
  expect(html).toContain('Unassigned');
  expect(html).not.toContain('>Assigned</span>');
  expect(html).not.toMatch(/Edit work order|Delete draft|Review and publish/);
});
it.each([null, createdAt])(
  'shows deletion only for a never-published draft (first publication %s)',
  (firstPublishedAt) => {
    const html = renderToStaticMarkup(
      createElement(WorkOrderTable, {
        initial: { rows: [{ ...row, status: 'DRAFT', firstPublishedAt }], page: 1, total: 1 },
        filters,
        zone,
      }),
    );
    expect(html).not.toContain('>Assigned</span>');
    expect(html.match(/bg-slate-100 text-slate-600[^>]*>Draft<\/span>/g)).toHaveLength(2);
    expect(html).toContain('Edit work order');
    expect(html).toContain('Review and publish');
    expect(html).not.toContain('Unpublish');
    expect(html.includes('Delete draft')).toBe(firstPublishedAt === null);
  },
);
it('distinguishes empty and filtered directories', () => {
  const render = (search: string) =>
    renderToStaticMarkup(
      createElement(WorkOrderTable, {
        initial: { rows: [], total: 0, page: 1 },
        filters: { ...filters, search },
        zone,
      }),
    );
  expect(render('')).toContain('No work orders have been created.');
  expect(render('')).not.toContain('Clear filters');
  expect(render('pump')).toContain('No work orders match');
  expect(render('pump')).toContain('Clear filters');
});
it('preserves the selected version and calendar date when a newer publication exists', () => {
  const person = { id: 'admin', name: 'Test Admin' };
  const version = {
    id: 'v1',
    name: 'Inspection',
    templateId: 'template',
    publishedAt: createdAt,
    version: 1,
    fieldCount: 2,
    requiredCount: 1,
  };
  const order = {
    ...row,
    creator: person,
    updater: person,
    createdBy: person.id,
    updatedBy: person.id,
    updatedAt: createdAt,
    publishedAt: createdAt,
    location: null,
    assignedToId: null,
    assignedTo: null,
    reviewer: null,
    reviewerClaimedAt: null,
    completedAt: null,
    reportAvailable: false,
    claimedAt: null,
    executionStatus: null,
    startedAt: null,
    enRouteAt: null,
    submittedAt: null,
    draftSavedAt: null,
    draftSavedById: null,
    latitude: null,
    longitude: null,
    targetAsset: 'Motor',
    instructions: '<script>unsafe</script>',
    templateVersion: version,
    templateCurrent: false,
    templateActive: true,
    latestVersion: { ...version, id: 'v2', version: 2 },
    assignments: [],
    history: [
      {
        id: 'h',
        assignment: null,
        assignmentReason: null,
        administrativeReason: null,
        event: 'PUBLISHED' as const,
        submission: null,
        activeWorkload: null,
        recommendedWorkload: null,
        revision: 1,
        actor: person,
        createdAt,
        templateVersion: version,
        previousVersion: null,
      },
    ],
  };
  const render = (active: boolean) =>
    renderToStaticMarkup(
      createElement(DetailsBody, {
        order: { ...order, templateActive: active },
        zone: 'America/Los_Angeles',
      }),
    );
  const html = render(true);
  expect(html).not.toContain('Execution status');
  const period = {
    id: 'period',
    role: 'WORKER' as const,
    user: { id: 'worker', name: 'Alex' },
    assignedBy: person,
    assignedAt: createdAt,
    endedBy: null,
    endedAt: null,
    endReason: null,
    enRouteAt: null,
    startedAt: null,
    requests: [{ id: 'pending', type: 'RELEASE' as const, reason: 'Shift change' }],
  };
  const active = renderToStaticMarkup(
    createElement(DetailsBody, {
      order: { ...order, assignments: [period] },
      changed: vi.fn(),
      zone,
    }),
  );
  expect(active).toContain('Release pending');
  expect(active).toContain('Shift change');
  expect(active).toContain('>Reassign</button>');
  expect(active).toContain('>Release</button>');
  const past = renderToStaticMarkup(
    createElement(DetailsBody, {
      order: {
        ...order,
        assignments: [
          { ...period, endedBy: person, endReason: 'RELEASED', endedAt: createdAt, requests: [] },
        ],
      },
      changed: vi.fn(),
      zone,
    }),
  );
  expect(past).toContain('Released by Test Admin');
  expect(past).not.toMatch(/>Reassign<|>Release</);
  const submitted = renderToStaticMarkup(
    createElement(DetailsBody, {
      order: {
        ...order,
        assignedToId: 'worker',
        assignedTo: { name: 'Worker' },
        claimedAt: createdAt,
        startedAt: createdAt,
        submittedAt: createdAt,
        executionStatus: 'AWAITING_REVIEW',
      },
      zone,
    }),
  );
  for (const label of ['Execution status', 'Awaiting Review', 'Started on', 'Submitted on'])
    expect(submitted).toContain(label);
  expect(submitted).not.toMatch(/Departed on|Last draft saved/);
  const completed = renderToStaticMarkup(
    createElement(DetailsBody, {
      zone,
      order: {
        ...order,
        assignedToId: 'worker',
        assignedTo: { name: 'Worker' },
        claimedAt: createdAt,
        reviewer: { name: 'Review lead' },
        reviewerClaimedAt: createdAt,
        completedAt: createdAt,
        reportAvailable: true,
        executionStatus: 'COMPLETED',
        history: [
          { ...order.history[0]!, event: 'RESUBMITTED_FOR_REVIEW', submission: { number: 2 } },
        ],
      },
    }),
  );
  for (const label of ['Review lead', 'Review claimed', 'Completed on', 'View Submission #2'])
    expect(completed).toContain(label);
  for (const value of [
    'Latest published version is v2.',
    'Preview v1',
    '31 Dec 2026',
    'Published by Test Admin',
    '2 fields',
    '1 required',
    '&lt;script&gt;',
  ])
    expect(html).toContain(value);
  expect(html).not.toContain('Preview v2');
  expect(render(false)).toContain('This template is inactive.');
  expect(render(false)).toContain('Preview v1');
  const mapConfig = parseMapConfig({});
  function details(latitude: number | null, longitude: number | null) {
    return renderToStaticMarkup(
      createElement(DetailsBody, {
        order: { ...order, latitude, longitude },
        zone: 'Asia/Jakarta',
        mapConfig,
      }),
    );
  }
  expect(details(null, null)).not.toContain('View map');
  const located = details(-6.2, 106.82);
  expect(located).toContain('-6.200000, 106.820000');
  expect(located).toContain('View map');
  expect(located).not.toContain('Select on map');
  expect(located).not.toContain('Loading map');
  expect(details(0, 0)).toContain('Outside the installed map area');
});

it('shows historical answers, finalized comments and read-only submission evidence', () => {
  const now = new Date();
  const html = renderToStaticMarkup(
    createElement(SubmissionBody, {
      zone: 'Asia/Jakarta',
      snapshot: {
        worker: 'Field worker',
        submittedAt: now,
        id: 'order',
        number: 2,
        evidence: [
          {
            id: 'image',
            fieldId: 'photo',
            originalName: 'meter.png',
            mediaType: 'image/png',
            sizeBytes: 100,
            uploadedAt: now,
          },
        ],
        responses: { reading: '42' },
        templateVersion: {
          name: 'Inspection',
          version: 2,
          definition: {
            schemaVersion: 1,
            fields: [
              { id: 'reading', type: 'input', label: 'Reading', required: true },
              {
                id: 'photo',
                type: 'file',
                label: 'Photo',
                required: true,
                allowedTypes: ['png'],
                maxSizeBytes: 100,
              },
            ],
          },
        },
        review: {
          reviewer: 'Reviewer',
          decision: 'REQUEST_REVISION',
          finalizedAt: now,
          remarks: 'Check units',
          comments: { photo: 'Retake <photo>', reading: 'Meter units' },
        },
      },
    }),
  );
  for (const value of [
    'Version 2',
    '42',
    'Reason for revision',
    'Check units',
    'Meter units',
    'meter.png',
    'Uploaded',
    'Preview',
    'Download',
    '/api/work-orders/order/submissions/2/evidence/photo?file=image',
    'Retake &lt;photo&gt;',
  ])
    expect(html).toContain(value);
  expect(html).not.toMatch(
    /<input|<textarea|<select|Replace file|Remove saved file|Select file|Save Draft/,
  );
  expect(html.match(/<button\b/g)).toHaveLength(1);
});

it('shows cancelled status on both layouts and hides unpublish', () => {
  const html = renderToStaticMarkup(
    createElement(WorkOrderTable, {
      initial: { rows: [{ ...row, cancelledAt: createdAt }], page: 1, total: 1 },
      filters,
      zone,
    }),
  );
  expect(html.match(/>Cancelled<\/span>/g)).toHaveLength(2);
  expect(html).not.toContain('Unpublish');
  expect(html).not.toContain('Amend work order');
});
