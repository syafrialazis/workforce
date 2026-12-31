import { it, expect, vi } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import { approvedSubmission } from '../submissions';
import { checkLimits, type Report } from './model';
import { generateReport } from './pool';
vi.mock('server-only', () => ({}));
const completed = {
  id: crypto.randomUUID(),
  templateVersionId: crypto.randomUUID(),
  submissionNumber: 3,
  completedAt: new Date(),
  executionStatus: 'COMPLETED',
  cancelledAt: null,
  status: 'PUBLISHED',
} as const;
it('matches the final approved snapshot and rejects every other lifecycle state', () => {
  expect(approvedSubmission(completed)).toEqual({
    workOrderId: completed.id,
    number: 3,
    templateVersionId: completed.templateVersionId,
    review: {
      decision: 'APPROVE',
      finalizedAt: { not: null },
      finalizedById: { not: null },
    },
  });
  for (const executionStatus of [
    null,
    'EN_ROUTE',
    'IN_PROGRESS',
    'AWAITING_REVIEW',
    'UNDER_REVIEW',
    'REVISION_REQUESTED',
  ] as const)
    expect(approvedSubmission({ ...completed, executionStatus })).toBeNull();
  for (const changes of [
    { status: 'DRAFT' },
    { completedAt: null },
    { cancelledAt: new Date() },
    { submissionNumber: 0 },
  ] as const)
    expect(approvedSubmission({ ...completed, ...changes })).toBeNull();
});
it('checks size and count boundaries', () => {
  const m = 1048576;
  checkLimits([]);
  checkLimits(Array(25).fill(2 * m));
  checkLimits(Array(5).fill(10 * m));
  for (const sizes of [[0], [10 * m + 1], Array(26).fill(1), [...Array(5).fill(10 * m), 1]])
    expect(() => checkLimits(sizes)).toThrow();
});
it('bounds waiting, removes cancellations and releases slots after errors', async () => {
  const controller = new AbortController();
  const gate = Promise.withResolvers<Report>();
  const load = vi.fn(() => gate.promise);
  const jobs = Array.from({ length: 25 }, () => generateReport(controller.signal, load));
  const settled = Promise.allSettled(jobs);
  await expect(generateReport(controller.signal, load)).rejects.toMatchObject({ status: 429 });
  expect(load).toHaveBeenCalledTimes(2);
  controller.abort();
  gate.reject(Error('unavailable'));
  expect((await settled).every((r) => r.status === 'rejected')).toBe(true);
  expect(load).toHaveBeenCalledTimes(2);
});
it('paginates long answers and rejects unsupported glyphs', async () => {
  const r: Report = {
    reference: 'WO-202612-000128',
    title: 'Test',
    number: 2,
    completed: '22 Dec',
    generated: '23 Dec',
    instructions: '',
    remarks: 'Accepted',
    notes: [],
    details: [],
    execution: [],
    responses: [{ label: 'Reading', answer: 'W'.repeat(5000), comment: 'Reviewed' }],
    files: [],
  };
  const render = () => generateReport(new AbortController().signal, async () => r);
  const result = await render();
  expect((await PDFDocument.load(result.bytes)).getPageCount()).toBeGreaterThan(1);
  r.title = '測';
  await expect(render()).rejects.toThrow(/U\+6E2C/);
  r.title = 'Inspection';
  r.files = ['E01', 'E02'].map((ref) => ({
    ref,
    label: 'Panel',
    name: 'café).heic',
    mime: 'image/heic',
    uploaded: 'Worker',
    bytes: new Uint8Array([1, 2, 3]),
  }));
  const attachments = await render();
  expect(attachments.warnings).toBe(2);
  const parsed = await PDFDocument.load(attachments.bytes);
  const files = parsed.catalog.lookup(PDFName.of('AF'), PDFArray);
  expect(files.size()).toBe(2);
  for (const [i, f] of r.files.entries()) {
    const spec = files.lookup(i, PDFDict);
    for (const key of ['F', 'UF'])
      expect(spec.lookup(PDFName.of(key), PDFHexString).decodeText()).toBe(f.ref + '-' + f.name);
  }
}, 15000);
