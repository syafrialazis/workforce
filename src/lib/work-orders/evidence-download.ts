import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { db } from '@/lib/db';
import { readEvidence } from './evidence-storage';

export const evidenceHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};
export const evidenceError = (message: string, status: number) =>
  Response.json({ message }, { status, headers: evidenceHeaders });
export const unavailable = () => evidenceError('Evidence is unavailable.', 404);
export const storageError = () =>
  evidenceError('Unable to access evidence storage. Try again later.', 503);

// Recheck the complete role-specific scope after reading and verifying the private file.
export async function downloadEvidence(
  where: Prisma.WorkOrderEvidenceWhereInput,
  deadline: number,
) {
  try {
    const file = await db.workOrderEvidence.findFirst({ where });
    if (!file) return unavailable();
    const bytes = await readEvidence(file);
    const authorized = await db.workOrderEvidence.findFirst({ where, select: { id: true } });
    if (!authorized || Date.now() >= deadline) return unavailable();
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...evidenceHeaders,
        'Content-Type': file.mediaType,
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition':
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(file.originalName).replace(
            /['()*]/g,
            (c) => '%' + c.charCodeAt(0).toString(16),
          ),
      },
    });
  } catch {
    return storageError();
  }
}
