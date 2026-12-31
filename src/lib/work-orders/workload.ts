import 'server-only';
import { z } from 'zod';
import type { AssignmentRole, Prisma, WorkOrderExecutionStatus } from '@/generated/prisma/client';

export const activeWorkerStates: WorkOrderExecutionStatus[] = [
  'EN_ROUTE',
  'IN_PROGRESS',
  'REVISION_REQUESTED',
];

// Scope each count to the relevant owner. A returned order retains its submission timestamp.
export const activeWork = {
  cancelledAt: null,
  status: 'PUBLISHED',
  assignedToId: { not: null },
  OR: [{ executionStatus: null }, { executionStatus: { in: activeWorkerStates } }],
} satisfies Prisma.WorkOrderWhereInput;

export const activeReviews = {
  cancelledAt: null,
  status: 'PUBLISHED',
  reviewerId: { not: null },
  executionStatus: 'UNDER_REVIEW',
} satisfies Prisma.WorkOrderWhereInput;

const recommendation = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.int().max(2147483646))
  .default(5);

export function recommendedWorkload() {
  return recommendation.parse(process.env.WORKER_RECOMMENDED_ACTIVE_ORDERS);
}

export function recommendedReviewWorkload() {
  return recommendation.parse(process.env.REVIEWER_RECOMMENDED_ACTIVE_ORDERS);
}

// Call inside the ownership transaction only when the destination adds active work.
export async function checkWorkload(
  tx: Prisma.TransactionClient,
  role: AssignmentRole,
  userId: string,
  acknowledgement?: { active: number; recommended: number },
) {
  const review = role === 'REVIEWER';
  const recommended = review ? recommendedReviewWorkload() : recommendedWorkload();
  const active = await tx.workOrder.count({
    where: review
      ? { ...activeReviews, reviewerId: userId }
      : { ...activeWork, assignedToId: userId },
  });
  if (
    active >= recommended &&
    (acknowledgement?.active !== active || acknowledgement.recommended !== recommended)
  ) {
    return { ok: false, warning: { active, recommended } } as const;
  }
  return { ok: true, active, recommended } as const;
}
