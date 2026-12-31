import { cpSync, mkdtempDisposableSync, readdirSync, writeFileSync } from 'node:fs';
import { backup as backupDatabase, DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, inject, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { evidenceActor, requireWorker } from '@/lib/auth/authorization';
import { testOnProviders } from '@/lib/test-providers';
import { PUT, GET, DELETE } from '@/app/api/work-orders/[id]/evidence/[fieldId]/route';
import { GET as submittedFile } from '@/app/api/work-orders/[id]/submissions/[number]/evidence/[fieldId]/route';
import { detachEvidence, discardUnused, readEvidence, storeEvidence } from './evidence-storage';
import { executeWorkOrder } from './mutations';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/authorization', () => ({ evidenceActor: vi.fn(), requireWorker: vi.fn() }));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
let db: PrismaClient;

testOnProviders(
  'preserves evidence through commit uncertainty, replacement and recovery',
  async (client, connections) => {
    db = client;
    using root = mkdtempDisposableSync(join(tmpdir(), 'wfm-files-'));
    using recovery = mkdtempDisposableSync(join(tmpdir(), 'wfm-recovery-'));
    for (const dir of [root, recovery]) writeFileSync(join(dir.path, '.wfm-evidence'), '');
    vi.stubEnv('EVIDENCE_ROOT', root.path);
    const origin = 'http://localhost:3000';
    vi.stubEnv('NEXTAUTH_URL', origin);
    vi.stubEnv('NEXTAUTH_SECRET', 'a'.repeat(64));
    vi.stubEnv('LOGIN_THROTTLE_SECRET', 'b'.repeat(64));
    const actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 60000 };
    vi.mocked(evidenceActor).mockResolvedValue(actor);
    vi.mocked(requireWorker).mockResolvedValue(actor);
    await db.user.create({
      data: { id: actor.id, name: 'Upload', email: 'worker@files.invalid', passwordHash: 'unused' },
    });
    const fieldId = crypto.randomUUID();
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const attribution = { createdBy: actor.id, updatedBy: actor.id };
    const template = await db.workOrderTemplateVersion.create({
      data: {
        template: { create: { ...attribution, publishedNameKey: 'file check' } },
        version: 1,
        name: 'File check',
        publisher: { connect: { id: actor.id } },
        definition: {
          schemaVersion: 1,
          fields: [
            {
              id: fieldId,
              type: 'file',
              label: 'Photo',
              required: true,
              allowedTypes: ['png'],
              maxSizeBytes: png.length,
            },
          ],
        },
      },
    });
    const now = new Date();
    const { id } = await db.workOrder.create({
      data: {
        ...attribution,
        referenceNumber: 'WO-202509-810001',
        title: 'File check',
        templateVersionId: template.id,
        status: 'PUBLISHED',
        publishedAt: now,
        firstPublishedAt: now,
        assignedToId: actor.id,
        claimedAt: now,
      },
    });
    await db.workOrder.update({
      where: { id },
      data: { executionStatus: 'IN_PROGRESS', startedAt: now, revision: 1 },
    });
    const original = await storeEvidence(png);
    let cleanup: Promise<void> | undefined;
    await db.$transaction(async (tx) => {
      await tx.workOrderEvidence.create({
        data: {
          ...original,
          fieldId,
          workOrderId: id,
          uploadedBy: actor.id,
          originalName: 'original.png',
          mediaType: 'image/png',
        },
      });
      if (process.env.DATABASE_PROVIDER === 'postgresql') {
        // The insert trigger holds the parent lock. Observe cleanup waiting on a
        // second connection before allowing this transaction to commit.
        cleanup = discardUnused(original.id, id);
        await vi.waitFor(
          async () => {
            const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`
          SELECT EXISTS (SELECT FROM pg_locks WHERE NOT granted
            AND pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS waiting`;
            expect(row?.waiting).toBe(true);
          },
          { timeout: 2500 },
        );
      }
    });
    await (cleanup ?? discardUnused(original.id, id));
    expect(await readEvidence(original)).toEqual(png);
    await expect(
      db.$transaction(async (tx) => {
        await detachEvidence(tx, id, fieldId, original.id);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    const url = origin + '/api/work-orders/' + id + '/evidence/' + fieldId;
    const context = { params: Promise.resolve({ id, fieldId }) };
    const upload = () =>
      PUT(
        new Request(url, {
          method: 'PUT',
          body: new Uint8Array(png),
          headers: {
            origin,
            'content-type': 'image/png',
            'x-file-name': 'update.png',
            'x-work-order-revision': '1',
            'x-evidence-id': original.id,
          },
        }),
        context,
      );
    const results = await Promise.all([upload(), upload()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const file = await db.workOrderEvidence.findFirstOrThrow({
      where: { workOrderId: id, current: { isNot: null } },
    });
    expect(file.id).not.toBe(original.id);
    expect(readdirSync(root.path).sort()).toEqual(['.wfm-evidence', file.id]);
    const backup = await readEvidence(file);
    const download = () => GET(new Request(url + '?file=' + file.id), context);
    const submit = () => executeWorkOrder({ action: 'submit', id, revision: 2, responses: {} });
    vi.stubEnv('EVIDENCE_ROOT', recovery.path);
    expect((await download()).status).toBe(503);
    expect((await submit()).ok).toBe(false);
    const path = join(recovery.path, file.id);
    writeFileSync(path, Buffer.alloc(backup.length));
    expect((await download()).status).toBe(503);
    expect((await submit()).ok).toBe(false);
    writeFileSync(path, backup);
    expect(Buffer.from(await (await download()).arrayBuffer())).toEqual(png);
    expect(await submit()).toMatchObject({ ok: true, revision: 3 });
    const submission = await db.workOrderSubmission.findFirstOrThrow({
      where: { workOrderId: id },
      select: { id: true, evidence: { select: { evidenceId: true, fieldId: true } } },
    });
    expect(submission.evidence).toEqual([{ evidenceId: file.id, fieldId }]);
    // A correction can remove the current attachment, never the submitted copy.
    const reviewer = await db.user.create({
      data: {
        name: 'Review',
        role: 'REVIEWER',
        email: 'reviewer@files.invalid',
        passwordHash: 'unused',
      },
    });
    await db.workOrder.update({
      where: { id },
      data: {
        executionStatus: 'UNDER_REVIEW',
        reviewerId: reviewer.id,
        reviewerClaimedAt: new Date(),
        updatedBy: reviewer.id,
        revision: 4,
      },
    });
    await db.workOrderReview.create({
      data: {
        submissionId: submission.id,
        reviewerId: reviewer.id,
        decision: 'REQUEST_REVISION',
        remarks: 'Replace the photo.',
        finalizedAt: new Date(),
        finalizedById: reviewer.id,
      },
    });
    await db.workOrder.update({
      where: { id },
      data: { executionStatus: 'REVISION_REQUESTED', revision: 5 },
    });
    const removed = await DELETE(
      new Request(url, {
        method: 'DELETE',
        headers: {
          origin,
          'x-work-order-revision': '5',
          'x-evidence-id': file.id,
        },
      }),
      context,
    );
    expect(removed.status).toBe(200);
    expect((await download()).status).toBe(404);
    vi.mocked(evidenceActor).mockResolvedValueOnce({ ...actor, id: reviewer.id });
    const historical = await submittedFile(new Request(url + '?file=' + file.id), {
      params: Promise.resolve({ id, fieldId, number: '1' }),
    });
    expect(historical.status).toBe(200);
    expect(Buffer.from(await historical.arrayBuffer())).toEqual(png);

    // The PostgreSQL runner restores the archive after all clients disconnect.
    if (!connections.file) {
      cpSync(recovery.path, inject('disposablePostgres')!.evidenceBackup, { recursive: true });
      return;
    }
    using snapshot = mkdtempDisposableSync(join(tmpdir(), 'wfm-snapshot-'));
    const copy = join(snapshot.path, 'restored.db');
    using source = new DatabaseSync(connections.file, { readOnly: true });
    await backupDatabase(source, copy);
    const files = join(snapshot.path, 'evidence');
    cpSync(recovery.path, files, { recursive: true });
    vi.stubEnv('EVIDENCE_ROOT', files);
    using restored = new DatabaseSync(copy, { readOnly: true });
    expect(restored.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect(restored.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    const metadata = restored
      .prepare(
        'SELECT e.id, e.sizeBytes, e.sha256 FROM WorkOrderEvidence e JOIN WorkOrderSubmissionEvidence s ON s.evidenceId = e.id WHERE s.submissionId = ? AND s.fieldId = ?',
      )
      .get(submission.id, fieldId);
    expect(metadata).toEqual({ id: file.id, sizeBytes: file.sizeBytes, sha256: file.sha256 });
    expect(await readEvidence(file)).toEqual(png);
  },
);
