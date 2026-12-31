import {
  downloadEvidence,
  evidenceError as error,
  unavailable,
  storageError,
  evidenceHeaders as headers,
} from '@/lib/work-orders/evidence-download';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { evidenceActor } from '@/lib/auth/authorization';
import { authEnvironment } from '@/lib/auth/environment';
import { db } from '@/lib/db';
import { publishSchema } from '@/lib/templates/validation';
import { writeOrder } from '@/lib/work-orders/mutations';
import { evidenceType } from '@/lib/work-orders/evidence-format';
import {
  detachEvidence,
  discardUnused,
  readEvidence,
  storeEvidence,
} from '@/lib/work-orders/evidence-storage';

type Context = { params: Promise<{ id: string; fieldId: string }> };
const address = z.object({ id: z.uuid(), fieldId: z.uuid() });

const conflict = () => error('This work order has changed. Reload it before continuing.', 409);

export async function GET(request: Request, context: Context) {
  const actor = await evidenceActor();
  if (!actor) return error('A worker session is required.', 403);
  const parsed = address.safeParse(await context.params);
  const key = z.uuid().safeParse(new URL(request.url).searchParams.get('file'));
  if (!parsed.success || !key.success) return unavailable();
  const { id, fieldId } = parsed.data;
  const where = {
    id: key.data,
    current: { isNot: null },
    fieldId,
    workOrderId: id,
    workOrder: {
      assignedToId: actor.id,
      cancelledAt: null,
      status: 'PUBLISHED' as const,
      assignedTo: { role: 'WORKER' as const, isActive: true, sessionVersion: actor.version },
      executionStatus: {
        in: [
          'IN_PROGRESS' as const,
          'REVISION_REQUESTED' as const,
          'AWAITING_REVIEW' as const,
          'UNDER_REVIEW' as const,
        ],
      },
    },
  };
  return downloadEvidence(where, actor.deadline);
}

async function readUpload(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = Buffer.alloc(limit);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return bytes.subarray(0, size);
    if (size + value.length > limit) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, size);
    size += value.length;
  }
}

const filename = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^<>:"/\\|?*\p{Cc}\p{Cf}]+$/u);

async function change(request: Request, context: Context) {
  if (request.headers.get('origin') !== authEnvironment.parse(process.env).NEXTAUTH_URL)
    return error('Invalid request origin.', 403);
  const actor = await evidenceActor();
  if (!actor) return error('A worker session is required.', 403);
  const parsed = address.safeParse(await context.params);
  const revision = z
    .string()
    .regex(/^\d{1,10}$/)
    .transform(Number)
    .pipe(z.int().max(2147483646))
    .safeParse(request.headers.get('x-work-order-revision'));
  if (!parsed.success || !revision.success) return error('Invalid work order or revision.', 400);
  const { id, fieldId } = parsed.data;
  const owner = {
    id,
    assignedToId: actor.id,
    cancelledAt: null,
    status: 'PUBLISHED' as const,
    executionStatus: { in: ['IN_PROGRESS' as const, 'REVISION_REQUESTED' as const] },
  };
  const removing = request.method === 'DELETE';
  let fresh: Awaited<ReturnType<typeof storeEvidence>> | undefined;
  try {
    const order = await db.workOrder.findFirst({
      where: owner,
      select: {
        revision: true,
        referenceNumber: true,
        templateVersionId: true,
        templateVersion: { select: { name: true, description: true, definition: true } },
        evidence: {
          where: { fieldId, current: { isNot: null } },
          select: { id: true, sizeBytes: true, sha256: true },
        },
      },
    });
    if (!order) return unavailable();
    if (order.revision !== revision.data) return conflict();
    const { name, description, definition } = order.templateVersion;
    const form = publishSchema.safeParse({
      name,
      description: description ?? undefined,
      definition,
    });
    const field = form.data?.definition.fields.find((f) => f.id === fieldId);
    if (field?.type !== 'file') return unavailable();
    const previous = order.evidence[0];
    if ((previous?.id ?? null) !== request.headers.get('x-evidence-id')) return conflict();
    if (removing && !previous) return unavailable();
    let upload;
    if (removing) {
      if (previous) await readEvidence(previous);
    } else {
      let originalName: string;
      try {
        originalName = filename.parse(decodeURIComponent(request.headers.get('x-file-name') ?? ''));
      } catch {
        return error('Choose a file with a valid name of up to 200 characters.', 400);
      }
      if (Number(request.headers.get('content-length')) > field.maxSizeBytes)
        return error('The file exceeds the size limit.', 413);
      const bytes = await readUpload(request, field.maxSizeBytes);
      if (!bytes) return error('The file is missing or exceeds the size limit.', 413);
      const mediaType = evidenceType(
        field,
        originalName,
        request.headers.get('content-type') ?? '',
        bytes,
      );
      if (!mediaType)
        return error('The file content or format does not match the field requirements.', 415);
      fresh = await storeEvidence(bytes);
      upload = {
        ...fresh,
        originalName,
        mediaType,
        workOrderId: id,
        fieldId,
        uploadedBy: actor.id,
      };
    }
    const replacement = upload;
    const result = await writeOrder(
      actor,
      'WORKER',
      async (tx) => {
        const now = new Date();
        const updated = await tx.workOrder.update({
          where: { ...owner, revision: order.revision, templateVersionId: order.templateVersionId },
          data: { revision: { increment: 1 }, updatedBy: actor.id },
          select: { revision: true },
        });
        if (previous) await detachEvidence(tx, id, fieldId, previous.id);
        const evidence = replacement
          ? await tx.workOrderEvidence.create({
              data: { ...replacement, uploadedAt: now },
              select: {
                id: true,
                fieldId: true,
                originalName: true,
                sizeBytes: true,
                mediaType: true,
                uploadedAt: true,
              },
            })
          : null;
        await tx.workOrderHistory.create({
          data: {
            event: removing
              ? 'EVIDENCE_REMOVED'
              : previous
                ? 'EVIDENCE_REPLACED'
                : 'EVIDENCE_ADDED',
            workOrderId: id,
            fieldId,
            revision: updated.revision,
            referenceNumber: order.referenceNumber,
            templateVersionId: order.templateVersionId,
            actorId: actor.id,
            createdAt: now,
          },
        });
        return { ok: true, revision: updated.revision, evidence } as const;
      },
      'Unable to save evidence. Check the work order before trying again.',
    );
    if (!result.ok) return error(result.message, 409);
    fresh = undefined;
    if (previous) await discardUnused(previous.id);
    revalidatePath('/my-work');
    revalidatePath('/work-orders');
    return Response.json(result, { headers });
  } catch {
    return storageError();
  } finally {
    if (fresh) await discardUnused(fresh.id, id);
  }
}

export { change as PUT, change as DELETE };
