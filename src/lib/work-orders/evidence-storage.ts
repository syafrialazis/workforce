import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, realpath, unlink, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { parseEnv } from '@/lib/env';
import { db } from '@/lib/db';
import type { Prisma } from '@/generated/prisma/client';
import { lockOrders } from './write-locks';

async function storagePath(id: string) {
  const root = parseEnv(process.env).EVIDENCE_ROOT;
  if (!root) throw Error('Evidence storage is not configured.');
  const resolved = await realpath(root);
  if (
    path.relative(path.resolve(root), resolved) !== '' ||
    !(await lstat(path.join(resolved, '.wfm-evidence'))).isFile()
  )
    throw Error('Evidence storage is unavailable.');
  return path.join(resolved, z.uuid().parse(id));
}

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function readEvidence({
  id,
  sizeBytes,
  sha256,
}: {
  id: string;
  sizeBytes: number;
  sha256: string;
}) {
  const file = await storagePath(id);
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size !== sizeBytes || sizeBytes > 10 * 1024 * 1024)
    throw Error('Invalid evidence file.');
  const bytes = await readFile(file);
  if (bytes.length !== sizeBytes || digest(bytes) !== sha256)
    throw Error('Evidence integrity check failed.');
  return bytes;
}

// The caller checks ownership, execution state and revision in this transaction.
export async function detachEvidence(
  tx: Prisma.TransactionClient,
  workOrderId: string,
  fieldId: string,
  evidenceId: string,
) {
  await tx.workOrderCurrentEvidence.delete({
    where: { workOrderId_fieldId: { workOrderId, fieldId }, evidenceId },
  });
  await tx.workOrderEvidence.deleteMany({
    where: { id: evidenceId, current: null, submitted: { none: {} } },
  });
}

export async function discardUnused(id: string, pendingOrderId?: string) {
  try {
    const lookup = (tx: Prisma.TransactionClient) =>
      tx.workOrderEvidence.findUnique({ where: { id }, select: { id: true } });
    // After a lost commit response, wait for the uploader's order update to settle
    // before looking for its evidence in a separate statement.
    const referenced =
      pendingOrderId && process.env.DATABASE_PROVIDER === 'postgresql'
        ? await db.$transaction(async (tx) => {
            await lockOrders(tx, pendingOrderId);
            return lookup(tx);
          })
        : await lookup(db);
    if (!referenced) await unlink(await storagePath(id));
  } catch {
    console.warn('Evidence cleanup incomplete. Reconcile private storage with the database.');
  }
}

export async function storeEvidence(bytes: Buffer) {
  const file = { id: randomUUID(), sizeBytes: bytes.length, sha256: digest(bytes) };
  const handle = await open(await storagePath(file.id), 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await readEvidence(file);
    return file;
  } catch (error) {
    await discardUnused(file.id);
    throw error;
  }
}
