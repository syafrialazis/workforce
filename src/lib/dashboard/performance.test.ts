import { it, expect, vi } from 'vitest';
import { monthRange, deadlineEnd } from './month';
import { median, durationBucket, performanceTotals } from './performance';
import { reviewTurnaround, attribution, type Evidence } from './attribution';
vi.mock('server-only', () => ({}));

const at = (hours: number) => new Date(Date.UTC(2026, 11, 23, hours));
function order(): Evidence {
  return {
    completedAt: at(10),
    assignedToId: 'w',
    reviewerId: 'r',
    submissionNumber: 3,
    history: [],
    assignments: [
      {
        id: 'a',
        userId: 'w',
        role: 'WORKER',
        assignedAt: at(0),
        startedAt: at(1),
        endedAt: at(10),
        endReason: 'COMPLETED',
      },
      {
        id: 'b',
        userId: 'r',
        role: 'REVIEWER',
        assignedAt: at(3),
        startedAt: null,
        endedAt: at(10),
        endReason: 'COMPLETED',
      },
    ],
    submissions: [2, 5, 8].map((h, i) => ({
      id: String(i),
      number: i + 1,
      revision: 10 + i,
      submittedAt: at(h),
      submittedBy: 'w',
      review: {
        decision: i === 2 ? 'APPROVE' : 'REQUEST_REVISION',
        finalizedAt: at(h + 2),
        finalizedById: 'r',
      },
    })),
  };
}
it('uses local half-open month ranges across DST and clamps future or malformed input', () => {
  const now = at(10);
  const d = monthRange('2026-03', now, 'America/New_York');
  expect(d.start.toISOString()).toBe('2026-03-01T05:00:00.000Z');
  expect(d.end.toISOString()).toBe('2026-04-01T04:00:00.000Z');
  for (const value of ['2027-01', '2026-00', '2026-13', null, ['2026-01'], '0000-01']) {
    const range = monthRange(value, now, 'Asia/Jakarta');
    expect(range.month).toBe('2026-12');
    expect(+range.end).toBe(+now + 1);
    expect(range.next).toBeNull();
  }
  expect(monthRange('2024-02', now, 'UTC').end.toISOString()).toBe('2024-03-01T00:00:00.000Z');
  expect(deadlineEnd('2026-12-23', 'Asia/Jakarta')).toBe(+at(17) - 1);
});
it('uses the first submission, ignores drafts and keeps missing starts independent', () => {
  const o = order();
  expect(attribution(o)).toEqual({ duration: 3600000, revisions: 2 });
  o.assignments[0]!.startedAt = null;
  expect(attribution(o)).toEqual({ duration: null, revisions: 2 });
  o.assignments[0]!.startedAt = at(3);
  expect(attribution(o).duration).toBeNull();
  o.submissions[1]!.review!.finalizedAt = null;
  expect(attribution(o).revisions).toBeNull();
});
it('distinguishes returning workers and inherited submissions', () => {
  const o = order();
  const worker = o.assignments[0]!;
  o.assignments.push({ ...worker, id: 'old', endedAt: at(4), endReason: 'RELEASED' });
  worker.assignedAt = at(5);
  worker.startedAt = null;
  expect(attribution(o)).toEqual({ duration: null, revisions: 1 });
  worker.assignedAt = at(9);
  expect(attribution(o)).toEqual({ duration: null, revisions: null });
});
it('allows a new reviewer to approve an inherited submission', () => {
  const o = order();
  const reviewer = o.assignments[1]!;
  o.assignments.push({ ...reviewer, id: 'old', endedAt: at(9), endReason: 'REASSIGNED' });
  reviewer.assignedAt = at(9);
  expect(attribution(o)).toEqual({ duration: 3600000, revisions: 0 });
  o.assignments.push({ ...reviewer, id: 'ambiguous' });
  expect(attribution(o)).toEqual({ duration: 3600000, revisions: null });
});
it('uses assignment changes to disambiguate a returning user at an exact boundary', () => {
  const o = order();
  const worker = o.assignments[0]!;
  o.assignments.push({ ...worker, id: 'earlier', endedAt: at(5), endReason: 'RELEASED' });
  worker.assignedAt = at(5);
  worker.startedAt = null;
  expect(attribution(o).revisions).toBeNull();
  o.history.push({
    actorId: 'admin',
    event: 'ASSIGNMENT_RELEASED',
    assignmentId: 'earlier',
    submissionId: null,
    revision: 10,
    createdAt: at(5),
  });
  expect(attribution(o).revisions).toBe(1);
});
it('counts the last millisecond on time and the next midnight one millisecond late', () => {
  const totals = performanceTotals('Asia/Jakarta');
  for (const time of [+at(17) - 1, +at(17)])
    totals.add({
      ...order(),
      id: String(time),
      title: 'Test',
      referenceNumber: 'R',
      completedAt: new Date(time),
      dueDate: '2026-12-23',
    });
  expect(totals.summary()).toMatchObject({ deadlines: [1, 1], averageDelay: 1, onTime: 0.5 });
});
it('requires ordered evidence for a zero duration', () => {
  const o = order();
  o.assignments[0]!.startedAt = at(2);
  expect(attribution(o).duration).toBeNull();
  o.history.push({
    actorId: 'w',
    event: 'WORK_STARTED',
    createdAt: at(2),
    revision: 9,
    assignmentId: null,
    submissionId: null,
  });
  expect(attribution(o).duration).toBe(0);
});
it('reconciles samples, late-only averages, deadlines, and stable ties', () => {
  const totals = performanceTotals('Asia/Jakarta');
  expect(totals.summary()).toMatchObject({ firstPass: null, averageDelay: null, median: null });
  for (const [id, dueDate] of ['2026-12-23', '2026-12-22', null, '2026-02-30'].entries())
    totals.add({ ...order(), id: String(id), title: 'Test', referenceNumber: 'WO', dueDate });
  expect(totals.summary()).toMatchObject({
    completed: 4,
    reviewed: 4,
    measured: 4,
    dated: 2,
    noDeadline: 1,
    invalid: 1,
    averageRevisions: 2,
    firstPass: 0,
    deadlines: [1, 1],
    onTime: 0.5,
    averageDelay: 17 * 3600000 + 1,
    latest: { id: '1' },
    most: { id: '0' },
    revisions: [0, 0, 4, 0],
    execution: [0, 4, 0, 0, 0],
  });
});
it('retains exact median and bucket boundaries', () => {
  expect(median([])).toBeNull();
  expect(median([4, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
  expect([0, 1, 2, 4, 8, 48].map((h) => durationBucket(h * 3600000))).toEqual([0, 1, 2, 3, 4, 4]);
  expect([1, 2, 4, 8].map((h) => durationBucket(h * 3600000 - 1))).toEqual([0, 1, 2, 3]);
});

it('measures only the final review interval regardless of earlier workers or drafts', () => {
  const o = order();
  expect(reviewTurnaround(o)).toBe(7200000);
  const reviewer = o.assignments[1]!;
  o.assignments.push({ ...reviewer, id: 'previous', endReason: 'RELEASED', endedAt: at(7) });
  reviewer.assignedAt = at(9);
  expect(reviewTurnaround(o)).toBe(3600000);
  o.submissions[2]!.submittedBy = 'former-worker';
  expect(attribution(o).duration).toBeNull();
  expect(reviewTurnaround(o)).toBe(3600000);
  o.submissions[0]!.submittedAt = at(11);
  expect(reviewTurnaround(o)).toBe(3600000);
  reviewer.assignedAt = at(11);
  expect(reviewTurnaround(o)).toBeNull();
});
it('rejects missing, contradictory and ambiguous review evidence', () => {
  const o = order();
  o.submissions[2]!.submittedAt = at(11);
  expect(reviewTurnaround(o)).toBeNull();
  o.submissions[2]!.submittedAt = at(10);
  expect(reviewTurnaround(o)).toBeNull();
  o.history.push({
    event: 'REVIEW_APPROVED',
    createdAt: at(10),
    revision: 14,
    actorId: 'r',
    submissionId: '2',
    assignmentId: null,
  });
  expect(reviewTurnaround(o)).toBe(0);
  o.assignments.push({ ...o.assignments[1]!, id: 'duplicate' });
  expect(reviewTurnaround(o)).toBeNull();
  o.submissions[2]!.review!.finalizedAt = null;
  expect(reviewTurnaround(o)).toBeNull();
});
it('keeps lifetime independent, includes weeks and resolves ties by input order', () => {
  const totals = performanceTotals('UTC');
  for (const [i, h] of [-330, -14, -14, 11, null].entries()) {
    const row = order();
    if (i === 0) row.assignments = [];
    totals.add({
      ...row,
      firstPublishedAt: h === null ? null : at(h),
      id: String(i),
      title: 'Test',
      referenceNumber: 'WO',
      dueDate: null,
    });
  }
  expect(totals.summary()).toMatchObject({
    completed: 5,
    completion: {
      count: 3,
      median: 24 * 3600000,
      shortest: { id: '1' },
      longest: { id: '0', value: 340 * 3600000 },
    },
    turnaround: {
      count: 4,
      average: 7200000,
      median: 7200000,
      shortest: { id: '1' },
      longest: { id: '1' },
    },
  });
});
