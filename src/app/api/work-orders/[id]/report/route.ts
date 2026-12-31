import { z } from 'zod';
import { readBody } from '@/lib/import/upload';
import { evidenceActor } from '@/lib/auth/authorization';
import { authEnvironment } from '@/lib/auth/environment';
import { evidenceHeaders } from '@/lib/work-orders/evidence-download';
import { checkAdmin, reportData } from '@/lib/work-orders/report/data';
import { generateReport } from '@/lib/work-orders/report/pool';
import { ReportError } from '@/lib/work-orders/report/model';

function failure(error: string, status: number) {
  return Response.json(
    { error },
    { status, headers: { ...evidenceHeaders, ...(status === 429 ? { 'Retry-After': '5' } : {}) } },
  );
}
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const deadline = AbortSignal.timeout(60000);
  const signal = AbortSignal.any([deadline, request.signal]);
  try {
    if (request.headers.get('origin') !== authEnvironment.parse(process.env).NEXTAUTH_URL)
      return failure('Invalid origin.', 403);
    const actor = await evidenceActor('ADMIN');
    if (!actor) return failure('Administrator access required.', 403);
    const id = z
      .uuid()
      .toLowerCase()
      .safeParse((await params).id);
    if (!id.success || new URL(request.url).search) return failure('Invalid report request.', 400);
    // Next can represent an empty POST as a zero-byte stream.
    if (
      request.body &&
      (await readBody(request, 0, 'Unexpected request body.')) instanceof Response
    )
      return failure('Invalid report request.', 400);
    const result = await generateReport(signal, (check) => reportData(id.data, actor, check));
    await checkAdmin(actor);
    signal.throwIfAborted();
    return new Response(result.bytes, {
      headers: {
        ...evidenceHeaders,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="' + result.reference + '.pdf"',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Preview-Warnings': String(result.warnings),
      },
    });
  } catch (error) {
    if (signal.aborted) return failure('Report generation was cancelled or timed out.', 504);
    if (error instanceof ReportError) return failure(error.message, error.status);
    return failure('The PDF could not be generated. Try again later.', 500);
  }
}
