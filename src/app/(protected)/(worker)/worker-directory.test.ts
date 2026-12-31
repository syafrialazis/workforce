import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { availableWorkSchema, myWorkSchema } from '@/lib/work-orders/validation';
import { Sheet } from '@/components/ui/sheet';
import { TemplateForm } from '@/components/templates/template-form';
import { WorkForm } from './_components/work-form';
import { WorkerDirectory } from './_components/worker-directory';
vi.mock('../work-orders/request-actions', () => ({}));
vi.mock('./actions', () => ({
  execute: vi.fn(),
  fetchAvailable: vi.fn(),
  fetchMine: vi.fn(),
  claim: vi.fn(),
  inspectAvailable: vi.fn(),
  inspectMine: vi.fn(),
}));
function render(
  view: 'available' | 'mine',
  empty = false,
  search = '',
  executionStatus: 'AWAITING_REVIEW' | null = null,
  active = 0,
) {
  const row = {
    id: 'test',
    revision: 0,
    title: 'Inspect <panel>',
    referenceNumber: 'WO-202612-000001',
    templateName: 'Inspection',
    version: 1,
    priority: 'HIGH' as const,
    location: 'Depot',
    dueDate: '2026-12-31',
    publishedAt: new Date(),
    executionStatus,
    pendingRequest: 'RELEASE' as const,
    claimedAt: view === 'mine' ? new Date('2026-12-16T18:00:00Z') : null,
  };
  return renderToStaticMarkup(
    createElement(WorkerDirectory, {
      view,
      zone: 'Asia/Jakarta',
      filters: (view === 'mine' ? myWorkSchema : availableWorkSchema).parse({ search }),
      initial: {
        rows: empty ? [] : [row],
        page: 1,
        total: empty ? 0 : 1,
        workload: { active, recommended: 5 },
      },
    }),
  );
}
it.each(['available', 'mine'] as const)('shows the full workload on the %s page', (view) => {
  expect(render(view)).toContain('0 active work orders');
  expect(render(view, true, 'missing', null, 1)).toContain('1 active work order</span>');
  const atLimit = render(view, false, '', null, 5);
  expect(atLimit).toContain('Recommended workload: 5');
  expect(atLimit).not.toContain('Above recommendation');
  const over = render(view, true, 'missing', null, 6);
  expect(over).toContain('6 active work orders');
  expect(over).toContain('Above recommendation');
});

it('exposes claim controls only for available work and formats assignment times locally', () => {
  expect(render('available', false, '', 'AWAITING_REVIEW')).toContain('Awaiting Review');
  const available = render('available');
  const mine = render('mine');
  for (const html of [available, mine]) {
    for (const label of [
      'Search work orders',
      'Filter by priority',
      'Sort work orders by',
      'Work order pagination',
      'Refresh',
      'Inspect &lt;panel&gt;',
      '31 Dec 2026',
      'Depot',
      'High',
    ])
      expect(html).toContain(label);
    expect(html).not.toMatch(/Unpublish|Edit work order|Delete draft/);
  }
  expect(available).toContain('Claim WO-202612-000001');
  expect(available).not.toMatch(/My Requests|Release pending/);
  expect(mine).toContain('My Requests');
  expect(mine).toContain('Release pending');
  expect(available).not.toContain('Filter by execution status');
  expect(mine).toContain('Filter by execution status');
  expect(mine).not.toContain('Claim WO-');
  expect(mine).toContain('Assigned');
  expect(render('mine', false, '', 'AWAITING_REVIEW')).toContain('Awaiting Review');
  expect(mine).toContain('17 Dec 2026');
});
it('distinguishes an empty pool, an empty assignment list and filtered results', () => {
  expect(render('available', true)).toContain('No work orders are available');
  expect(render('mine', true)).toContain('href="/available-work"');
  const filtered = render('mine', true, 'missing');
  expect(filtered).toContain('No work orders match');
  expect(filtered).toContain('Clear filters');
});

const definition = {
  schemaVersion: 1 as const,
  fields: [
    { type: 'input' as const, id: 'reading', label: 'Reading', required: true },
    { type: 'checkbox' as const, id: 'safe', label: 'Safe', required: false },
    {
      type: 'radio' as const,
      id: 'state',
      label: 'Condition',
      required: false,
      options: [{ id: 'good', label: 'Good' }],
    },
  ],
};
it('shows server validation beside the relevant response', () => {
  const html = renderToStaticMarkup(
    createElement(TemplateForm, {
      definition,
      responses: {
        values: {},
        change: vi.fn(),
        disabled: false,
        errors: { reading: 'Enter a response.' },
      },
    }),
  );
  expect(html).toMatch(/role="alert"[^>]*>Enter a response\./);
  expect(html).toContain('data-field="reading"');
  expect(html).toMatch(/Reading<span[^>]*text-red-700[^>]*> \*<\/span>/);
  expect(html).not.toMatch(/Safe<span[^>]*text-red-700/);
});

it.each(['IN_PROGRESS', 'AWAITING_REVIEW', 'UNDER_REVIEW', 'REVISION_REQUESTED'] as const)(
  'restores responses and limits editing in %s',
  (executionStatus) => {
    const revision = executionStatus === 'REVISION_REQUESTED';
    const submitted = executionStatus !== 'IN_PROGRESS' && !revision;
    const now = new Date();
    const html = renderToStaticMarkup(
      createElement(
        Sheet,
        {},
        createElement(WorkForm, {
          initial: {
            id: 'order',
            revision: 2,
            title: 'Inspect',
            referenceNumber: 'WO',
            priority: 'NORMAL',
            dueDate: null,
            location: 'Depot',
            latitude: null,
            longitude: null,
            targetAsset: null,
            instructions: 'Inspect panel',
            claimedAt: now,
            startedAt: now,
            inherited: revision,
            enRouteAt: null,
            draftSavedAt: now,
            submittedAt: submitted || revision ? now : null,
            feedback: revision
              ? { reason: 'Recheck meter', comments: { reading: 'Include units' } }
              : null,
            executionStatus,
            responses: { reading: '42', safe: false, state: 'good' },
            evidence: [],
            templateVersion: { version: 1, name: 'Inspection', definition },
          },
          zone: 'Asia/Jakarta',
          busy: false,
          setBusy: vi.fn(),
          setDirty: vi.fn(),
          refresh: vi.fn(),
        }),
      ),
    );
    expect(html).toContain('Inspect panel');
    expect(html.includes('This assignment was previously held by another worker.')).toBe(revision);
    expect(html.includes('Fields marked')).toBe(!submitted);
    if (submitted) {
      expect(html).toContain(
        executionStatus === 'UNDER_REVIEW' ? 'Under Review' : 'Awaiting Review',
      );
      expect(html).toContain('>42<');
      expect(html).toContain('>No<');
      expect(html).toContain('>Good<');
      expect(html).not.toMatch(/<input|Save Draft|Submit for Review/);
    } else {
      expect(html).toContain('value="42"');
      expect(html).toContain('aria-checked="true"');
      expect(html).toContain('Draft saved');
      expect(html).toContain('Save Draft');
      if (revision) {
        expect(html).toContain('Recheck meter');
        expect(html).toContain('Include units');
        expect(html).toContain('Resubmit for Review');
        expect(html).not.toContain('Submit for Review');
      } else expect(html).toContain('Submit for Review');
    }
  },
);
