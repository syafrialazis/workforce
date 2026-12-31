import { evidenceActor } from '@/lib/auth/authorization';
import { authEnvironment } from '@/lib/auth/environment';
import { isCurrentAdministrator } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { readBody, reply, mime } from '@/lib/import/upload';
import { applicationTimeZone } from '@/lib/operational-settings';
import { exportRegister } from '@/lib/work-orders/register';
import { exportWorkbook, ExportError } from '@/lib/work-orders/export';
import { exportRequestSchema } from '@/lib/work-orders/validation';

export async function POST(request: Request) {
  if (request.headers.get('origin') !== authEnvironment.parse(process.env).NEXTAUTH_URL)
    return reply({ error: 'Invalid origin.' }, 403);
  const actor = await evidenceActor('ADMIN');
  if (!actor) return reply({ error: 'Administrator access required.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
    return reply({ error: 'Use JSON.' }, 415);
  const invalid = { error: 'Please review the search and filter criteria.' };
  try {
    const body = await readBody(request, 4096, 'Request too large.');
    if (body instanceof Response) return body;
    let input: unknown;
    try {
      input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    } catch {
      return reply(invalid, 400);
    }
    const parsed = exportRequestSchema.safeParse(input);
    if (!parsed.success) return reply(invalid, 400);
    const { format, ...filters } = parsed.data;
    const register = format === 'register';
    const { file, count, warnings } = register
      ? await exportRegister(filters, actor.id)
      : await exportWorkbook(filters);
    if (!(await isCurrentAdministrator(db, actor)))
      return reply({ error: 'Please sign in again.' }, 403);
    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: applicationTimeZone() })
      .format(new Date())
      .replaceAll('-', '');
    return new Response(new Uint8Array(file), {
      headers: {
        'Content-Type': mime,
        'Content-Disposition':
          'attachment; filename="work-orders-' +
          (register ? 'register' : 'export') +
          '-' +
          date +
          '.xlsx"',
        'Cache-Control': 'private, no-store',
        'X-Export-Count': String(count),
        'X-Export-Warnings': String(warnings),
      },
    });
  } catch (error) {
    if (error instanceof ExportError) return reply({ error: error.message }, 422);
    return reply({ error: 'The workbook could not be prepared. Please try again.' }, 500);
  }
}
