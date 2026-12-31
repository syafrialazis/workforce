import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Prisma } from '@/generated/prisma/client';
import { requireReviewer } from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { publishSchema } from '@/lib/templates/validation';
import { writeOrder } from './mutations';
import { lockOrders } from './write-locks';
import { invalidateRequests } from './assignment-requests';
import { reviewerScope, submissionAddress } from './submissions';

const multiline = (limit: number) =>
  z
    .string()
    .max(limit)
    .refine(
      (value) => !/\p{Cc}/u.test(value.replace(/[\r\n\t]/g, '')),
      'Remove unsupported control characters.',
    );
const content = z
  .strictObject({
    fieldComments: z.record(z.uuid(), multiline(2000)),
    remarks: multiline(5000),
    decision: z.enum(['APPROVE', 'REQUEST_REVISION']).nullable(),
  })
  .refine(
    (value) => Buffer.byteLength(JSON.stringify(value)) <= 256 * 1024,
    'Review draft exceeds 256 KiB.',
  );

export type DraftContent = z.infer<typeof content>;
const command = submissionAddress.extend({
  submissionId: z.uuid(),
  revision: z.int().nonnegative().max(2147483646),
  content,
});

async function editableAttempt(
  tx: Prisma.TransactionClient,
  actor: Awaited<ReturnType<typeof requireReviewer>>,
  address: z.infer<typeof submissionAddress>,
) {
  const scope = reviewerScope(actor, address);
  const attempt = await tx.workOrderSubmission.findFirst({
    where: { ...scope, workOrder: { ...scope.workOrder, executionStatus: 'UNDER_REVIEW' } },
    select: {
      id: true,
      templateVersionId: true,
      templateVersion: { select: { name: true, description: true, definition: true } },
      workOrder: { select: { revision: true, referenceNumber: true } },
      review: {
        select: {
          draftSavedById: true,
          finalizedAt: true,
          draftSavedAt: true,
          fieldComments: true,
          remarks: true,
          decision: true,
        },
      },
    },
  });
  if (!attempt) return null;
  const { review, templateVersion } = attempt;
  if (review?.finalizedAt) return null;
  const inherited = !!review?.draftSavedById && review.draftSavedById !== actor.id;
  const { definition } = publishSchema.parse({
    ...templateVersion,
    description: templateVersion.description ?? undefined,
  });
  const fields = new Set(definition.fields.map((field) => field.id));
  const saved = content.parse({
    fieldComments: review?.fieldComments ?? {},
    remarks: review?.remarks ?? '',
    decision: inherited ? null : (review?.decision ?? null),
  });
  if (Object.keys(saved.fieldComments).some((id) => !fields.has(id)))
    throw new Error('Invalid saved review comments.');
  return {
    fields,
    hasReview: !!review,
    templateVersionId: attempt.templateVersionId,
    referenceNumber: attempt.workOrder.referenceNumber,
    draft: {
      submissionId: attempt.id,
      revision: attempt.workOrder.revision,
      draftSavedAt: review?.draftSavedAt ?? null,
      ...(inherited && { inherited: true, previousDecision: review.decision }),
      content: saved,
    },
  };
}

export async function myReviewDraft(input: unknown) {
  const actor = await requireReviewer();
  const address = submissionAddress.parse(input);
  const attempt = await db.$transaction((tx) => editableAttempt(tx, actor, address));
  return Date.now() < actor.deadline ? (attempt?.draft ?? null) : null;
}

const conflict = {
  ok: false,
  message:
    'This review has changed or is no longer available. Copy your edits before reopening it.',
} as const;

async function persistReview(input: unknown, finalize: boolean) {
  const actor = await requireReviewer();
  const parsed = command.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message:
        'Check the review fields and limits. Each comment allows 2,000 characters, remarks allow 5,000, and the total limit is 256 KiB.',
    } as const;
  const { id, number, revision, submissionId, content } = parsed.data;
  if (finalize && !content.decision)
    return { ok: false, message: 'Select a review decision.' } as const;
  if (finalize && content.decision === 'REQUEST_REVISION' && !content.remarks.trim())
    return { ok: false, message: 'Enter a reason for requesting revision.' } as const;
  const approved = content.decision === 'APPROVE';
  const executionStatus = approved ? 'COMPLETED' : 'REVISION_REQUESTED';
  return writeOrder(
    actor,
    'REVIEWER',
    async (tx) => {
      await lockOrders(tx, id);
      const attempt = await editableAttempt(tx, actor, { id, number });
      const next = { ...content, fieldComments: { ...content.fieldComments } };
      for (const [key, value] of Object.entries(next.fieldComments)) {
        if (attempt && !attempt.fields.has(key))
          return { ok: false, message: 'A comment does not belong to this submission.' } as const;
        if (!value.trim()) delete next.fieldComments[key];
      }
      if (!attempt && finalize) {
        // Only acknowledge an identical retry of the immediately preceding transition.
        const prior = await tx.workOrderReview.findFirst({
          where: {
            submissionId,
            finalizedById: actor.id,
            finalizedAt: { not: null },
            submission: {
              workOrderId: id,
              number,
              workOrder: {
                cancelledAt: null,
                status: 'PUBLISHED',
                reviewerId: actor.id,
                submissionNumber: number,
                revision: revision + 1,
                executionStatus,
              },
            },
          },
          select: { finalizedAt: true, decision: true, remarks: true, fieldComments: true },
        });
        if (!prior?.finalizedAt) return conflict;
        const { finalizedAt, ...saved } = prior;
        return isDeepStrictEqual(saved, next) ? ({ ok: true, finalizedAt } as const) : conflict;
      }
      if (!attempt || attempt.draft.submissionId !== submissionId) return conflict;
      const { draft, referenceNumber, templateVersionId } = attempt;
      if (revision > draft.revision || revision < draft.revision - 1) return conflict;
      if (!finalize && draft.draftSavedAt && isDeepStrictEqual(next, draft.content))
        return { ok: true, draft } as const;
      if (revision !== draft.revision) return conflict;
      const now = new Date();
      // SQLite checks the finalized review before allowing the order to transition.
      const data = finalize
        ? { ...next, finalizedAt: now, finalizedById: actor.id }
        : { ...next, draftSavedAt: now, draftSavedById: actor.id };
      if (attempt.hasReview) {
        await tx.workOrderReview.update({
          where: {
            submissionId,
            finalizedAt: null,
            submission: reviewerScope(actor, { id, number }),
          },
          data,
        });
      } else {
        await tx.workOrderReview.create({ data: { ...data, submissionId, reviewerId: actor.id } });
      }
      await tx.workOrder.update({
        where: {
          id,
          revision,
          reviewerId: actor.id,
          cancelledAt: null,
          status: 'PUBLISHED',
          executionStatus: 'UNDER_REVIEW',
          submissionNumber: number,
        },
        data: {
          revision: { increment: 1 },
          updatedBy: actor.id,
          ...(finalize && { executionStatus, completedAt: approved ? now : null }),
        },
        select: { id: true },
      });
      await tx.workOrderHistory.create({
        data: {
          workOrderId: id,
          submissionId,
          referenceNumber,
          templateVersionId,
          actorId: actor.id,
          revision: revision + 1,
          createdAt: now,
          event: !finalize
            ? 'REVIEW_DRAFT_SAVED'
            : approved
              ? 'REVIEW_APPROVED'
              : 'REVISION_REQUESTED',
        },
      });
      if (finalize && approved) await invalidateRequests(tx, id, actor.id, now, 'COMPLETED');
      if (finalize) return { ok: true, finalizedAt: now } as const;
      return {
        ok: true,
        draft: { submissionId, revision: revision + 1, content: next, draftSavedAt: now },
      } as const;
    },
    finalize
      ? 'Unable to finalize the review. Check My Reviews before trying again.'
      : 'Unable to save the review draft. Check My Reviews before trying again.',
  );
}

export async function saveReviewDraft(input: unknown) {
  const result = await persistReview(input, false);
  if (!result.ok) return result;
  return result.draft ? ({ ok: true, draft: result.draft } as const) : conflict;
}

export async function finalizeReview(input: unknown) {
  const result = await persistReview(input, true);
  if (!result.ok) return result;
  return result.finalizedAt ? ({ ok: true, finalizedAt: result.finalizedAt } as const) : conflict;
}
