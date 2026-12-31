import { z } from 'zod';
import { deadlineEnd } from './month.ts';
import { finalApproval, reviewTurnaround, attribution, type Evidence } from './attribution.ts';

type Order = Evidence & {
  id: string;
  title: string;
  referenceNumber: string;
  dueDate: string | null;
  firstPublishedAt?: Date | null;
};
export type Highlight = Pick<Order, 'id' | 'title' | 'referenceNumber' | 'dueDate'> & {
  completedAt: Date;
  value: number;
};
const date = z.iso.date();
const hour = 3600000;
export function median(values: number[]) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return (values[mid]! + values[Math.floor((values.length - 1) / 2)]!) / 2;
}
export function durationBucket(ms: number) {
  return [1, 2, 4, 8].filter((h) => ms >= h * hour).length;
}

function durationStats() {
  const values: number[] = [];
  let sum = 0,
    shortest: Highlight | null = null,
    longest: Highlight | null = null;
  function add(row: Highlight) {
    if (!Number.isFinite(row.value) || row.value < 0) return;
    values.push(row.value);
    sum += row.value;
    if (!shortest || row.value < shortest.value) shortest = row;
    if (!longest || row.value > longest.value) longest = row;
  }
  function summary() {
    return {
      count: values.length,
      average: values.length ? sum / values.length : null,
      median: median(values),
      shortest,
      longest,
    };
  }
  return { add, summary };
}
export type DurationSummary = ReturnType<ReturnType<typeof durationStats>['summary']>;

// Input is ordered by completion then ID. Strict comparisons keep the earliest tie.
export function performanceTotals(zone: string) {
  let completed = 0,
    revisionTotal = 0,
    delayTotal = 0,
    noDeadline = 0,
    invalid = 0;
  const revisions = [0, 0, 0, 0],
    execution = [0, 0, 0, 0, 0],
    deadlines = [0, 0];
  const durations = durationStats(),
    turnaround = durationStats(),
    completion = durationStats();
  let most: Highlight | null = null,
    latest: Highlight | null = null;
  function add(order: Order) {
    const { id, title, referenceNumber, dueDate, completedAt } = order;
    if (!completedAt) throw Error('Missing completion timestamp');
    completed++;
    const record = (value: number) => ({ id, title, referenceNumber, dueDate, completedAt, value });
    const approval = finalApproval(order);
    const result = attribution(order, approval);
    const review = reviewTurnaround(order, approval);
    if (review !== null) turnaround.add(record(review));
    if (order.firstPublishedAt) completion.add(record(+completedAt - +order.firstPublishedAt));
    if (result.revisions !== null) {
      const n = result.revisions;
      revisions[Math.min(3, n)]!++;
      revisionTotal += n;
      if (n > 0 && (!most || n > most.value)) most = record(n);
    }
    if (result.duration !== null) {
      const ms = result.duration;
      durations.add(record(ms));
      execution[durationBucket(ms)]!++;
    }
    if (dueDate === null) {
      noDeadline++;
      return;
    }
    if (!date.safeParse(dueDate).success) {
      invalid++;
      return;
    }
    const delay = +completedAt - deadlineEnd(dueDate, zone);
    if (delay <= 0) {
      deadlines[0]!++;
      return;
    }
    deadlines[1]!++;
    delayTotal += delay;
    if (!latest || delay > latest.value) latest = record(delay);
  }
  function summary() {
    const stats = durations.summary();
    const reviewed = revisions.reduce((a, b) => a + b, 0);
    const dated = deadlines[0]! + deadlines[1]!;
    return {
      completed,
      reviewed,
      dated,
      measured: stats.count,
      turnaround: turnaround.summary(),
      completion: completion.summary(),
      revisions,
      execution,
      deadlines,
      noDeadline,
      invalid,
      firstPass: reviewed ? revisions[0]! / reviewed : null,
      averageRevisions: reviewed ? revisionTotal / reviewed : null,
      averageExecution: stats.average,
      median: stats.median,
      onTime: dated ? deadlines[0]! / dated : null,
      averageDelay: deadlines[1] ? delayTotal / deadlines[1] : null,
      most,
      shortest: stats.shortest,
      longest: stats.longest,
      latest,
    };
  }
  return { add, summary };
}
