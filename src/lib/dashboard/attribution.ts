import type { Prisma } from '@/generated/prisma/client';

export const evidence = {
  assignedToId: true,
  reviewerId: true,
  submissionNumber: true,
  completedAt: true,
  assignments: {
    select: {
      id: true,
      role: true,
      userId: true,
      assignedAt: true,
      startedAt: true,
      endedAt: true,
      endReason: true,
    },
  },
  submissions: {
    orderBy: { number: 'asc' },
    select: {
      id: true,
      number: true,
      revision: true,
      submittedAt: true,
      submittedBy: true,
      review: { select: { decision: true, finalizedAt: true, finalizedById: true } },
    },
  },
  history: {
    where: {
      event: {
        in: [
          'WORK_STARTED',
          'REVIEW_APPROVED',
          'ASSIGNMENT_RELEASED',
          'ASSIGNMENT_REASSIGNED',
          'REVISION_REQUESTED',
        ],
      },
    },
    select: {
      event: true,
      actorId: true,
      assignmentId: true,
      submissionId: true,
      createdAt: true,
      revision: true,
    },
  },
} satisfies Prisma.WorkOrderSelect;
export type Evidence = Prisma.WorkOrderGetPayload<{ select: typeof evidence }>;
type Period = Evidence['assignments'][number];

function finalPeriod(order: Evidence, role: Period['role'], owner: string | null) {
  const periods = order.assignments.filter((p) => p.role === role);
  const closed = periods.filter((p) => p.endReason === 'COMPLETED');
  const last = closed[0];
  if (
    !last ||
    closed.length !== 1 ||
    last.userId !== owner ||
    !last.assignedAt ||
    !last.endedAt ||
    +last.endedAt !== Number(order.completedAt) ||
    !(last.assignedAt <= last.endedAt)
  )
    return;
  const previous = periods.filter((p) => p.id !== last.id);
  if (
    previous.some((p) => !p.endedAt || !(p.assignedAt <= p.endedAt && p.endedAt <= last.assignedAt))
  )
    return;
  // A returning user can leave and re-enter in the same millisecond.
  const boundaries = previous.filter(
    (p) => p.userId === owner && Number(p.endedAt) === +last.assignedAt,
  );
  const changes = boundaries.map((p) =>
    order.history.find(
      (h) =>
        h.assignmentId === p.id &&
        (h.event === 'ASSIGNMENT_RELEASED' || h.event === 'ASSIGNMENT_REASSIGNED'),
    ),
  );
  const { assignedAt, endedAt } = last;
  const contains = (time: Date, revision?: number) => {
    if (time < assignedAt) return false;
    if (+time === +assignedAt && boundaries.length) {
      if (!revision || changes.some((c) => !c)) return null;
      return changes.every((c) => c!.revision < revision);
    }
    return time <= endedAt;
  };
  return { period: last, contains };
}

export function finalApproval(order: Evidence) {
  const submission = order.submissions.at(-1);
  const review = submission?.review;
  if (
    !submission ||
    submission.number !== order.submissionNumber ||
    !order.completedAt ||
    !submission.submittedAt ||
    !(submission.submittedAt <= order.completedAt) ||
    review?.decision !== 'APPROVE' ||
    !review.finalizedAt ||
    +review.finalizedAt !== +order.completedAt ||
    order.submissions
      .slice(0, -1)
      .some((s) => s.review?.decision === 'APPROVE' && s.review.finalizedAt)
  )
    return;
  const reviewer =
    review.finalizedById === order.reviewerId
      ? finalPeriod(order, 'REVIEWER', review.finalizedById)
      : undefined;
  return { submission, reviewer, approvedAt: review.finalizedAt };
}

// Reviewer responsibility is independent of the worker who authored the final submission.
export function reviewTurnaround(order: Evidence, approval = finalApproval(order)) {
  if (!approval?.reviewer) return null;
  const { submission, reviewer, approvedAt } = approval;
  const assigned = reviewer.period.assignedAt;
  const start = Math.max(+submission.submittedAt, +assigned);
  const ms = +approvedAt - start;
  // A completed period and an immutable submission must both precede the approval.
  if (ms === 0) {
    const event = order.history.find(
      (h) =>
        h.event === 'REVIEW_APPROVED' &&
        h.actorId === reviewer.period.userId &&
        h.submissionId === submission.id &&
        +h.createdAt === +approvedAt,
    );
    if (
      !event ||
      event.revision <= submission.revision ||
      !reviewer.contains(approvedAt, event.revision)
    )
      return null;
  }
  return ms >= 0 ? ms : null;
}

export function attribution(order: Evidence, approval = finalApproval(order)) {
  const missing = { duration: null, revisions: null };
  const attempts = order.submissions;
  if (
    !approval ||
    attempts.some(
      (s, i) =>
        s.number !== i + 1 ||
        !(s.submittedAt <= order.completedAt!) ||
        (i > 0 && s.submittedAt < attempts[i - 1]!.submittedAt),
    )
  )
    return missing;
  const { submission: approved, reviewer } = approval;
  const worker = finalPeriod(order, 'WORKER', order.assignedToId);
  if (!worker || approved.submittedBy !== worker.period.userId) return missing;
  const owned = attempts.map(
    (s) => s.submittedBy === worker.period.userId && worker.contains(s.submittedAt, s.revision),
  );
  if (!owned.at(-1) || owned.includes(null)) return missing;
  const firstIndex = owned.indexOf(true);
  if (owned.slice(firstIndex).includes(false)) return missing;
  const first = attempts[firstIndex]!;
  const start = worker.period.startedAt;
  let duration: number | null = null;
  if (start && worker.period.assignedAt <= start && start <= first.submittedAt) {
    const delta = +first.submittedAt - +start;
    if (
      delta > 0 ||
      order.history.some(
        (h) =>
          h.event === 'WORK_STARTED' &&
          h.actorId === worker.period.userId &&
          +h.createdAt === +start &&
          h.revision < first.revision &&
          worker.contains(start, h.revision),
      )
    )
      duration = delta;
  }

  const unavailable = { duration, revisions: null };
  if (!reviewer || reviewer.period.userId !== order.reviewerId) return unavailable;
  let revisions = 0;
  for (const s of attempts.slice(firstIndex, -1)) {
    const r = s.review;
    if (
      !r?.finalizedAt ||
      !r.finalizedById ||
      r.decision !== 'REQUEST_REVISION' ||
      !(r.finalizedAt >= s.submittedAt && r.finalizedAt <= attempts[s.number]!.submittedAt)
    )
      return unavailable;
    if (r.finalizedAt < reviewer.period.assignedAt) continue;
    if (r.finalizedById !== reviewer.period.userId) {
      if (
        +r.finalizedAt === +reviewer.period.assignedAt &&
        order.assignments.some(
          (p) =>
            p.role === 'REVIEWER' &&
            p.userId === r.finalizedById &&
            Number(p.endedAt) === Number(r.finalizedAt),
        )
      )
        continue;
      return unavailable;
    }
    const event =
      +r.finalizedAt === +reviewer.period.assignedAt
        ? order.history.find((h) => h.event === 'REVISION_REQUESTED' && h.submissionId === s.id)
        : undefined;
    const included = reviewer.contains(r.finalizedAt, event?.revision);
    if (included === null) return unavailable;
    if (included) revisions++;
  }
  return { duration, revisions };
}
