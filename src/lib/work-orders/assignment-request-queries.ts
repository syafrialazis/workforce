import 'server-only';
import { readSnapshot } from '../directory-read';
import { requestFilters } from './request-directory';
import { z } from 'zod';
import type { Prisma } from '@/generated/prisma/client';
import { requireAdministrator, requireAssignee } from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { listSchema } from './validation';
import {
  replacementWhere,
  replacementCandidates,
  personalFilters,
  requestPage,
} from './assignment-directory';
import {
  activeReviews,
  activeWork,
  recommendedReviewWorkload,
  recommendedWorkload,
} from './workload';

const id = z.uuid().toLowerCase();
const person = { select: { name: true } };
const outcome = {
  id: true,
  role: true,
  type: true,
  status: true,
  requestedAt: true,
  reason: true,
  resolvedAt: true,
  resolutionReason: true,
  nominatedUser: person,
  replacement: person,
} satisfies Prisma.WorkOrderAssignmentRequestSelect;

export async function myAssignmentContext(input: unknown) {
  const actor = await requireAssignee();
  return db.workOrderAssignment.findFirst({
    where: { workOrderId: id.parse(input), role: actor.role, userId: actor.id, endedAt: null },
    select: { id: true, requests: { where: { status: 'PENDING' }, select: outcome } },
  });
}

export async function nominationOptions(input: unknown) {
  const actor = await requireAssignee();
  const { assignmentId, search } = z
    .strictObject({ assignmentId: id, search: listSchema.shape.search })
    .parse(input);
  return readSnapshot(db, async (tx) => {
    const period = await tx.workOrderAssignment.findFirst({
      where: { id: assignmentId, userId: actor.id, role: actor.role, endedAt: null },
      select: { workOrderId: true },
    });
    if (!period || !search) return [];
    return replacementCandidates(
      tx,
      replacementWhere(period.workOrderId, actor.role, actor.id),
      search,
      false,
    );
  });
}

export async function myAssignmentRequests(input: unknown = {}) {
  const actor = await requireAssignee();
  const filter = personalFilters.parse(input);
  return readSnapshot(db, async (tx) => {
    const { paging, total, page } = await requestPage(tx, { ...filter, requestedById: actor.id });
    const rows = await tx.workOrderAssignmentRequest.findMany({
      ...paging,
      select: { ...outcome, workOrder: { select: { referenceNumber: true } } },
    });
    return { total, page, rows };
  });
}

const adminRequest = {
  ...outcome,
  requestedBy: person,
  resolvedBy: person,
  requestedById: true,
  resolvedById: true,
  replacementId: true,
  nominatedUserId: true,
  assignmentId: true,
  workOrder: {
    select: {
      id: true,
      referenceNumber: true,
      title: true,
      revision: true,
      executionStatus: true,
      cancelledAt: true,
      assignedTo: person,
      reviewer: person,
    },
  },
} as const;
export async function selectedRequest(value: unknown) {
  await requireAdministrator();
  const parsed = id.safeParse(value);
  if (!parsed.success) return null;
  return db.workOrderAssignmentRequest.findUnique({
    where: { id: parsed.data },
    select: adminRequest,
  });
}
export async function listAssignmentRequests(input: unknown = {}) {
  await requireAdministrator();
  const filter = requestFilters.parse(input);
  return readSnapshot(db, async (tx) => {
    const { paging, ids, ...page } = await requestPage(tx, filter);
    const rows = await tx.workOrderAssignmentRequest.findMany({
      ...paging,
      select: adminRequest,
    });
    if (ids) rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return { ...page, rows };
  });
}

export async function replacementOptions(input: unknown) {
  await requireAdministrator();
  const { assignmentId, search } = z
    .strictObject({ assignmentId: id, search: listSchema.shape.search })
    .parse(input);
  return readSnapshot(db, async (tx) => {
    const period = await tx.workOrderAssignment.findFirst({
      where: { id: assignmentId, endedAt: null },
      select: { workOrderId: true, role: true, userId: true },
    });
    if (!period) return null;
    const review = period.role === 'REVIEWER';
    const addsWork = await tx.workOrder.findFirst({
      where: { id: period.workOrderId, ...(review ? activeReviews : activeWork) },
      select: { id: true },
    });
    const recommended = review ? recommendedReviewWorkload() : recommendedWorkload();
    const selected = await replacementCandidates(
      tx,
      replacementWhere(period.workOrderId, period.role, period.userId),
      search,
      true,
    );
    const ids = selected.map((user) => user.id);
    const people = await tx.user.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        name: true,
        email: true,
        _count: {
          select: {
            assignedWorkOrders: { where: activeWork },
            reviewedOrders: { where: activeReviews },
          },
        },
      },
    });
    return people
      .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
      .map(({ _count, ...user }) => {
        const active = review ? _count.reviewedOrders : _count.assignedWorkOrders;
        return { ...user, active, projected: active + Number(!!addsWork), recommended };
      });
  });
}
