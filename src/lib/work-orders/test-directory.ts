import assert from 'node:assert/strict';
import { readSnapshot } from '../directory-read.ts';
import type { PrismaClient } from '@/generated/prisma/client';
import { adminDirectory, workerDirectory } from './directory.ts';
import { availableWorkSchema, listSchema, myWorkSchema } from './validation.ts';

export async function checkOrderDirectory(db: PrismaClient) {
  const account = (role: 'WORKER' | 'ADMIN') =>
    db.user.create({
      data: {
        name: role,
        role,
        email: role.toLowerCase() + '@orders.invalid',
        passwordHash: 'unused',
      },
    });
  const admin = await account('ADMIN');
  const worker = await account('WORKER');
  const template = await db.workOrderTemplate.create({
    data: {
      createdBy: admin.id,
      updatedBy: admin.id,
      publishedNameKey: 'directory orders',
      versions: {
        create: {
          version: 1,
          name: 'Directory orders',
          publishedBy: admin.id,
          definition: { fields: [] },
        },
      },
    },
    include: { versions: true },
  });
  const now = new Date('2026-06-10T12:00:00Z');
  const search = 'asset%_';
  const titles = ['Zebra', 'alpha', '\u00c9clair'];
  for (const [i, title] of titles.entries()) {
    await db.workOrder.create({
      data: {
        referenceNumber: 'WO-202606-90000' + i,
        title,
        targetAsset: search,
        status: 'PUBLISHED',
        templateVersionId: template.versions[0]!.id,
        createdBy: admin.id,
        updatedBy: admin.id,
        publishedAt: now,
        firstPublishedAt: now,
        priority: 'HIGH',
        dueDate: i === 0 ? '2026-06-01' : i === 1 ? '2026-06-20' : null,
        ...(i === 0 ? { latitude: 0, longitude: 0 } : {}),
        ...(i === 2 ? { assignedToId: worker.id, claimedAt: now } : {}),
      },
    });
  }
  const list = (filters: object) =>
    adminDirectory(
      db,
      listSchema.parse({ search, priority: 'HIGH', ...filters }),
      undefined,
      undefined,
      now,
    );
  const page = await list({ sort: 'dueDate', order: 'asc', page: 99, status: 'PUBLISHED' });
  for (const query of [search, '']) {
    const exported = await readSnapshot(db, (tx) =>
      adminDirectory(
        db,
        listSchema.parse({ search: query, priority: 'HIGH', sort: 'dueDate', order: 'asc' }),
        tx,
        1,
        now,
      ),
    );
    assert.deepEqual(
      exported.rows.map((row) => row.title),
      titles.slice(0, 2),
    );
    assert.deepEqual(
      exported.rows.map((row) => Boolean(row.overdue)),
      [true, false],
    );
  }
  assert.equal(page.page, 1);
  assert.deepEqual(
    page.rows.map((r) => r.title),
    titles,
  );
  const byTitle = await workerDirectory(
    db,
    availableWorkSchema.parse({ search, sort: 'title', order: 'asc' }),
    worker.id,
    false,
  );
  assert.deepEqual(
    byTitle.rows.map((row) => row.title),
    [titles[1], titles[0]],
  );
  assert.equal((await list({ status: 'OVERDUE' })).total, 1);
  assert.equal((await list({ status: 'UPCOMING' })).total, 1);
  assert.equal((await list({ status: 'IN_EXECUTION' })).total, 1);
  const available = await list({ status: 'UNCLAIMED', sort: 'availableSince' });
  assert.equal(available.total, 2);
  assert.equal(new Date(available.rows[0]!.availableSince!).getTime(), now.getTime());
  const counted = await list({ search: '', status: 'UNCLAIMED', sort: 'availableSince' });
  assert.ok(counted.total >= 2);
  const nearby = await workerDirectory(
    db,
    availableWorkSchema.parse({
      search,
      proximity: { latitude: 0, longitude: 0, radius: 1, nearest: true },
    }),
    worker.id,
    false,
  );
  assert.equal(nearby.total, 1);
  assert.equal(nearby.rows[0]?.title, titles[0]);
  for (const field of ['targetAsset', 'searchLocation', 'latitude', 'longitude'])
    assert.ok(!(field in nearby.rows[0]!));
  for (const sort of ['claimedAt', 'title']) {
    const mine = await workerDirectory(
      db,
      myWorkSchema.parse({ sort, executionStatus: 'ASSIGNED' }),
      worker.id,
      true,
    );
    assert.equal(mine.total, 1);
    assert.equal(mine.rows[0]?.title, titles[2]);
    assert.equal(mine.rows[0]?.pendingRequest, null);
  }
}
