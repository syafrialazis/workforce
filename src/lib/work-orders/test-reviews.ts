import assert from 'node:assert/strict';
import type { PrismaClient } from '@/generated/prisma/client';
import { availableReviews, myReviews, readReviewDetails } from './directory.ts';
import { availableReviewsSchema, myReviewsSchema } from './validation.ts';
import {
  replacementCandidates,
  replacementWhere,
  requestPage,
  personalFilters,
} from './assignment-directory.ts';
import { requestFilters } from './request-directory.ts';

export async function checkAvailableReviews(
  db: PrismaClient,
  id: string,
  reviewer: string,
  worker: string,
) {
  const filters = availableReviewsSchema.parse({ search: 'Test', sort: 'assignee' });
  const page = await availableReviews(db, reviewer, filters);
  const row = page.rows.find((r) => r.id === id);
  assert.ok(row);
  assert.equal(row.submissionNumber, 1);
  for (const field of ['responses', 'latitude', 'longitude', 'instructions', 'evidence'])
    assert.ok(!(field in row));
  assert.equal((await readReviewDetails(db, reviewer, id, false))?.id, id);
  assert.equal(await readReviewDetails(db, worker, id, false), null);
  assert.ok(!(await availableReviews(db, worker, filters)).rows.some((r) => r.id === id));
}

export async function checkAssignedReview(
  db: PrismaClient,
  id: string,
  reviewer: string,
  reference: string,
) {
  assert.equal(await readReviewDetails(db, reviewer, id, false), null);
  assert.equal((await readReviewDetails(db, reviewer, id, true))?.id, id);
  const assignment = await db.workOrderAssignment.findFirstOrThrow({
    where: { workOrderId: id, userId: reviewer, endedAt: null },
  });
  const request = await db.workOrderAssignmentRequest.create({
    data: {
      assignmentId: assignment.id,
      workOrderId: id,
      role: 'REVIEWER',
      requestedById: reviewer,
      creationRequestId: crypto.randomUUID(),
      type: 'RELEASE',
      reason: 'Private reason',
      requestedAt: new Date(assignment.assignedAt.getTime() + 1000),
    },
  });
  const page = await myReviews(
    db,
    reviewer,
    myReviewsSchema.parse({ reviewStatus: 'UNDER_REVIEW' }),
  );
  assert.equal(page.rows.find((r) => r.id === id)?.pendingRequest, 'RELEASE');
  assert.equal(
    (await myReviews(db, reviewer, myReviewsSchema.parse({ reviewStatus: 'RESUBMITTED' }))).total,
    0,
  );
  const personal = personalFilters.parse({ search: reference.toLowerCase() });
  for (const search of ['%', '_']) {
    assert.equal(
      (await requestPage(db, { ...personal, search, requestedById: reviewer })).total,
      0,
    );
  }
  assert.equal((await requestPage(db, { ...personal, requestedById: reviewer })).total, 1);
  assert.equal(
    (await requestPage(db, { ...personal, requestedById: crypto.randomUUID() })).total,
    0,
  );
  const admin = await requestPage(db, requestFilters.parse({ sort: 'type', search: reference }));
  assert.deepEqual(admin.ids, [request.id]);
  assert.equal(
    (await requestPage(db, requestFilters.parse({ search: 'Private reason' }))).total,
    0,
  );
  const where = replacementWhere(id, 'REVIEWER', reviewer);
  const nominees = await replacementCandidates(db, where, 'REVIEWER-', false);
  assert.equal(nominees.length, 1);
  assert.notEqual(nominees[0]!.id, reviewer);
  assert.ok(!('email' in nominees[0]!));
  assert.equal((await replacementCandidates(db, where, '@example.invalid', false)).length, 0);
  assert.ok((await replacementCandidates(db, where, '@example.invalid', true)).length > 0);
}
