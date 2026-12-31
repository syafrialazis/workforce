import { createHmac } from 'node:crypto';
import type { PrismaClient } from '@/generated/prisma/client';

const windowMs = 900000;
export function throttleKey(email: string, secret: string) {
  return createHmac('sha256', secret).update(email).digest('hex');
}
// Reserve a slot atomically, including concurrent attempts. Login keeps its five-slot limit.
export async function reserve(
  db: Pick<PrismaClient, '$queryRaw' | 'loginThrottle'>,
  key: string,
  now = Date.now(),
  limit = 5,
) {
  const cutoff = now - windowMs;
  const rows = await db.$queryRaw<unknown[]>`
    INSERT INTO "LoginThrottle" ("key", "attempts", "windowStartedAt", "updatedAt")
    VALUES (${key}, 1, ${now}, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "attempts" = CASE WHEN "LoginThrottle"."windowStartedAt" <= ${cutoff}
        THEN 1 ELSE "LoginThrottle"."attempts" + 1 END,
      "windowStartedAt" = CASE WHEN "LoginThrottle"."windowStartedAt" <= ${cutoff}
        THEN excluded."windowStartedAt" ELSE "LoginThrottle"."windowStartedAt" END,
      "blockedUntil" = CASE WHEN "LoginThrottle"."windowStartedAt" > ${cutoff}
        AND "LoginThrottle"."attempts" = ${limit - 1} THEN CAST(${now + windowMs} AS BIGINT) END,
      "updatedAt" = excluded."updatedAt"
    WHERE "LoginThrottle"."blockedUntil" IS NULL OR "LoginThrottle"."blockedUntil" <= ${now}
    RETURNING "attempts"
  `;
  if (Math.random() < 0.01)
    await db.loginThrottle.deleteMany({
      where: { updatedAt: { lt: BigInt(now - 86400000 - windowMs) } },
    });
  return rows.length === 1;
}
