import { z } from 'zod';
import { evidenceActor } from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { downloadEvidence, evidenceError, unavailable } from '@/lib/work-orders/evidence-download';
import { reviewerScope, submissionAddress } from '@/lib/work-orders/submissions';

const address = submissionAddress.extend({
  number: z
    .string()
    .regex(/^[1-9]\d{0,9}$/)
    .transform(Number)
    .pipe(submissionAddress.shape.number),
  fieldId: z.uuid(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; number: string; fieldId: string }> },
) {
  const reviewer = await evidenceActor('REVIEWER');
  const actor = reviewer ?? (await evidenceActor('ADMIN'));
  if (!actor) return evidenceError('A reviewer or administrator session is required.', 403);
  const parsed = address.safeParse(await context.params);
  const key = z.uuid().safeParse(new URL(request.url).searchParams.get('file'));
  if (!parsed.success || !key.success) return unavailable();
  const { id, number, fieldId } = parsed.data;
  const submission = reviewer ? reviewerScope(reviewer, parsed.data) : { workOrderId: id, number };
  const response = await downloadEvidence(
    {
      id: key.data,
      workOrderId: id,
      fieldId,
      submitted: { some: { fieldId, submission } },
    },
    actor.deadline,
  );
  // Administrators are not an order relation, so recheck their session separately after I/O.
  if (!reviewer && response.ok) {
    const current = await db.user.findFirst({
      where: { id: actor.id, role: 'ADMIN', isActive: true, sessionVersion: actor.version },
      select: { id: true },
    });
    if (!current || Date.now() >= actor.deadline) return unavailable();
  }
  return response;
}
