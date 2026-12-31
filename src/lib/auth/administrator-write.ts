import 'server-only';
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { reserveWriter } from '../sqlite-write.ts';
import { lockAccount, writeTransaction } from '../write-transaction.ts';
import { isCurrentAdministrator } from './session.ts';

export async function administratorWrite<T, D>(
  db: PrismaClient,
  actor: { id: string; version: number; deadline: number },
  denied: D,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  try {
    return await writeTransaction(db, async (tx) => {
      if (Date.now() >= actor.deadline) return denied;
      await lockAccount(tx, actor.id);
      if (!(await isCurrentAdministrator(tx, actor))) return denied;
      await reserveWriter(tx);
      if (Date.now() >= actor.deadline) return denied;
      const result = await write(tx);
      if (Date.now() >= actor.deadline) throw denied;
      return result;
    });
  } catch (error) {
    if (error === denied) return denied;
    throw error;
  }
}
