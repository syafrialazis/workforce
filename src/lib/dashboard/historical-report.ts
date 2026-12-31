import 'server-only';
import type { PrismaClient } from '@/generated/prisma/client';
import { evidence } from './attribution.ts';
import { performanceTotals } from './performance.ts';
import { throughputQuery, type MonthlyCounts } from './throughput.ts';
import { monthRange } from './month.ts';

export async function readHistoricalReport(
  db: PrismaClient,
  range: ReturnType<typeof monthRange>,
  now: Date,
  zone: string,
) {
  const totals = performanceTotals(zone);
  const take = 200;
  let cursor: string | undefined;
  // Completed orders are immutable. Keep the same upper bound across batches.
  for (;;) {
    const rows = await db.workOrder.findMany({
      where: {
        status: 'PUBLISHED',
        cancelledAt: null,
        executionStatus: 'COMPLETED',
        completedAt: { gte: range.start, lt: range.end },
      },
      orderBy: [{ completedAt: 'asc' }, { id: 'asc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take,
      select: {
        id: true,
        title: true,
        referenceNumber: true,
        dueDate: true,
        firstPublishedAt: true,
        ...evidence,
      },
    });
    for (const row of rows) totals.add(row);
    if (rows.length < take) break;
    cursor = rows.at(-1)!.id;
  }
  const summary = totals.summary();
  const events = await db.$queryRaw<
    { month: string; published: bigint; completed: bigint; cancelled: bigint }[]
  >(throughputQuery(range, now, zone, summary.completed));
  const throughput: MonthlyCounts[] = events.map((r) => ({
    month: r.month,
    published: Number(r.published),
    completed: Number(r.completed),
    cancelled: Number(r.cancelled),
  }));
  return { range, zone, throughput, ...summary };
}
