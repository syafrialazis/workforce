import 'server-only';
import { Prisma } from '../../generated/prisma/client.ts';
import { monthRange } from './month.ts';

export type MonthlyCounts = {
  month: string;
  published: number;
  completed: number;
  cancelled: number;
};

// One bounded statement, with an independent index range for each event.
// Only the authorized history reader executes this SQL.
export function throughputQuery(
  selected: ReturnType<typeof monthRange>,
  now: Date,
  zone: string,
  completed: number,
) {
  const months = [selected];
  while (months.length < 6) {
    const previous = months[0]!.previous;
    if (!previous) break;
    months.unshift(monthRange(previous, now, zone));
  }
  const rows = months.map(({ month, start, end }) => {
    const completions =
      month === selected.month
        ? Prisma.sql`CAST(${completed} AS BIGINT)`
        : Prisma.sql`(SELECT COUNT(*) FROM "WorkOrder" WHERE status='PUBLISHED' AND "executionStatus"='COMPLETED' AND "cancelledAt" IS NULL AND "completedAt">=${start} AND "completedAt"<${end})`;
    return Prisma.sql`SELECT CAST(${month} AS TEXT) AS month,
 (SELECT COUNT(*) FROM "WorkOrder" WHERE "firstPublishedAt">=${start} AND "firstPublishedAt"<${end}) AS published,
 ${completions} AS completed,
 (SELECT COUNT(*) FROM "WorkOrder" WHERE "cancelledAt">=${start} AND "cancelledAt"<${end}) AS cancelled`;
  });
  return Prisma.sql`${Prisma.join(rows, ' UNION ALL ')} ORDER BY month`;
}
