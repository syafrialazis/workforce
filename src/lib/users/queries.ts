import 'server-only';
import { z } from 'zod';
import { db } from '@/lib/db';
import { requireRole } from '@/lib/auth/authorization';
import {
  activeWork,
  activeReviews,
  recommendedWorkload,
  recommendedReviewWorkload,
} from '@/lib/work-orders/workload';
import { readUserDirectory } from './directory';
import { listSchema } from './validation';

export type { UserRow } from './directory';

export async function userSummary() {
  await requireRole(['ADMIN']);
  const groups = await db.user.groupBy({ by: ['role', 'isActive'], _count: true });
  let active = 0,
    inactive = 0,
    admins = 0;
  for (const group of groups) {
    if (group.isActive) active += group._count;
    else inactive += group._count;
    if (group.isActive && group.role === 'ADMIN') admins = group._count;
  }
  return { total: active + inactive, active, inactive, admins };
}

export async function listUsers(input: unknown) {
  const actor = await requireRole(['ADMIN']);
  return readUserDirectory(db, actor.id, listSchema.parse(input));
}
export type UserList = Awaited<ReturnType<typeof listUsers>>;

export async function userDetails(id: string) {
  await requireRole(['ADMIN']);
  const user = await db.user.findUnique({
    where: { id: z.uuid().parse(id) },
    select: {
      name: true,
      email: true,
      role: true,
      isActive: true,
      lastLoginAt: true,
      passwordChangedAt: true,
      mustChangePassword: true,
      temporaryPasswordExpiresAt: true,
      activationExpiresAt: true,
      createdAt: true,
      updatedAt: true,
      creator: { select: { name: true } },
      updater: { select: { name: true } },
      _count: {
        select: {
          assignedWorkOrders: { where: activeWork },
          reviewedOrders: { where: activeReviews },
        },
      },
    },
  });
  if (!user) return null;
  const { mustChangePassword, temporaryPasswordExpiresAt, _count, ...details } = user;
  let credentialStatus = 'Established';
  if (mustChangePassword) {
    if (details.activationExpiresAt)
      credentialStatus =
        details.activationExpiresAt.getTime() <= Date.now()
          ? 'Invitation expired'
          : 'Activation pending';
    else if (!temporaryPasswordExpiresAt) credentialStatus = 'Change incomplete';
    else
      credentialStatus =
        temporaryPasswordExpiresAt.getTime() <= Date.now()
          ? 'Temporary password expired'
          : 'Change required';
  } else if (temporaryPasswordExpiresAt) credentialStatus = 'Credential unavailable';
  const workload =
    user.role === 'WORKER'
      ? { active: _count.assignedWorkOrders, recommended: recommendedWorkload() }
      : user.role === 'REVIEWER'
        ? { active: _count.reviewedOrders, recommended: recommendedReviewWorkload() }
        : null;
  return { ...details, workload, credentialStatus, temporaryPasswordExpiresAt };
}
export type Details = NonNullable<Awaited<ReturnType<typeof userDetails>>>;
