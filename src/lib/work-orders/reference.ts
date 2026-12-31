import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { applicationTimeZone } from '../operational-settings.ts';

// Call inside the creation transaction. A null result means the month is full.
export async function allocateWorkOrderReference(tx: Prisma.TransactionClient, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: applicationTimeZone(),
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = parts.find((part) => part.type === 'year')!.value;
  const month = parts.find((part) => part.type === 'month')!.value;
  const key = year + month;
  const [row] = await tx.$queryRaw<{ lastNumber: number | bigint }[]>`
    INSERT INTO "WorkOrderSequence" ("monthKey", "lastNumber")
    VALUES (${key}, 1)
    ON CONFLICT ("monthKey") DO UPDATE
    SET "lastNumber" = "WorkOrderSequence"."lastNumber" + 1
    WHERE "WorkOrderSequence"."lastNumber" < 999999
    RETURNING "lastNumber"
  `;
  return row ? `WO-${key}-${String(row.lastNumber).padStart(6, '0')}` : null;
}
