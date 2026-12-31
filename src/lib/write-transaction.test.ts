import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { Prisma } from '@/generated/prisma/client';
import { testDatabase } from './test-database';
import { checkAdministratorRace, checkOrderWrites, checkTemplateRace } from './test-concurrency';
import { reserveWriter } from './sqlite-write';
import { writeTransaction } from './write-transaction';

vi.mock('server-only', () => ({}));

const database = testDatabase();
const { db } = database;
afterAll(database.close);
afterEach(() => vi.unstubAllEnvs());

it('preserves one active administrator during reciprocal deactivation', async () => {
  await database.onPeer(() => checkAdministratorRace(db, database.db));
});

it('preserves one worker and reviewer across competing claims', async () => {
  await database.onPeer(() => checkOrderWrites(db, database.db));
});

it('preserves the winning template edit after a stale retry', async () => {
  await database.onPeer(() => checkTemplateRace(db, database.db));
});

it('retries a PostgreSQL deadlock but propagates an unrelated adapter error', async () => {
  vi.stubEnv('DATABASE_PROVIDER', 'postgresql');
  const deadlock = new Error('conflict', {
    cause: { kind: 'TransactionWriteConflict', originalCode: '40P01' },
  });
  deadlock.name = 'DriverAdapterError';
  const failure = new Error('connection lost', {
    cause: { kind: 'ConnectionClosed', originalCode: '08006' },
  });
  failure.name = 'DriverAdapterError';
  const write = vi.fn().mockRejectedValueOnce(deadlock).mockRejectedValue(failure);
  await expect(writeTransaction(db, write)).rejects.toBe(failure);
  expect(write).toHaveBeenCalledTimes(2);
});

it('rechecks the SQLite snapshot when a peer commits before writer reservation', async () => {
  const peer = new DatabaseSync(database.file);
  try {
    peer.exec('PRAGMA journal_mode = WAL');
    const seen: number[] = [];
    await writeTransaction(db, async (tx) => {
      seen.push(await tx.loginThrottle.count());
      if (seen.length === 1)
        peer.exec(
          "INSERT INTO LoginThrottle (key,attempts,windowStartedAt,updatedAt) VALUES ('peer',1,0,0)",
        );
      await reserveWriter(tx);
    });
    expect(seen).toEqual([0, 1]);
  } finally {
    peer.close();
  }
});

it('rolls back each failed attempt and stops after three transaction conflicts', async () => {
  const conflict = new Prisma.PrismaClientKnownRequestError('conflict', {
    code: 'P2034',
    clientVersion: Prisma.prismaVersion.client,
  });
  let attempts = 0;
  await expect(
    writeTransaction(db, async (tx) => {
      attempts++;
      await tx.loginThrottle.create({
        data: { key: 'retry', attempts: 1, windowStartedAt: 0n, updatedAt: 0n },
      });
      throw conflict;
    }),
  ).rejects.toBe(conflict);
  expect(attempts).toBe(3);
  expect(await db.loginThrottle.findUnique({ where: { key: 'retry' } })).toBeNull();
});

it.each(['P2002', 'P2028', 'P1008'])('does not retry %s', async (code) => {
  const failure = new Prisma.PrismaClientKnownRequestError('failure', {
    code,
    clientVersion: Prisma.prismaVersion.client,
  });
  const write = vi.fn(async () => {
    throw failure;
  });
  await expect(writeTransaction(db, write)).rejects.toBe(failure);
  expect(write).toHaveBeenCalledTimes(1);
});
