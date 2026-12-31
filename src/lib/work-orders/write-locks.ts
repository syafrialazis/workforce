import 'server-only';
import { Prisma, type Role } from '../../generated/prisma/client.ts';
import { lockAccount } from '../write-transaction.ts';

export const activeAccount = {
  isActive: true,
  mustChangePassword: false,
  temporaryPasswordExpiresAt: null,
  activationTokenHash: null,
  activationExpiresAt: null,
} satisfies Prisma.UserWhereInput;

export async function authorizeOrderWrite(
  tx: Prisma.TransactionClient,
  actor: { id: string; version: number },
  role: Role,
) {
  await lockAccount(tx, actor.id);
  return tx.user.findFirst({
    where: { id: actor.id, role, ...activeAccount, sessionVersion: actor.version },
    select: { id: true },
  });
}

// Lock the parent before changing its requests, reviews or assignment periods.
// Overlapping publication batches take their locks in the same order.
export async function lockOrders(tx: Prisma.TransactionClient, ...ids: string[]) {
  if (process.env.DATABASE_PROVIDER === 'postgresql')
    await tx.$queryRaw`
      SELECT id FROM "WorkOrder" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE
    `;
}
