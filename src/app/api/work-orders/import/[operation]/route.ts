import { evidenceActor } from '@/lib/auth/authorization';
import { authEnvironment } from '@/lib/auth/environment';
import { WorkbookError } from '@/lib/import/archive';
import { reply, upload } from '@/lib/import/upload';
import { confirm, preview } from '@/lib/work-orders/import/commit';
export async function POST(
  request: Request,
  { params }: { params: Promise<{ operation: string }> },
) {
  if (request.headers.get('origin') !== authEnvironment.parse(process.env).NEXTAUTH_URL)
    return reply({ error: 'Invalid origin.' }, 403);
  const actor = await evidenceActor('ADMIN');
  if (!actor) return reply({ error: 'Administrator access required.' }, 403);
  const { operation } = await params;
  if (!['preview', 'commit', 'status'].includes(operation))
    return reply({ error: 'Unknown action.' }, 404);
  try {
    const token = request.headers.get('X-Import-Token') ?? '';
    if (operation === 'status') return reply(await confirm(actor, token));
    const file = await upload(request);
    if (file instanceof Response) return file;
    if (operation === 'preview') return reply(await preview(actor, file));
    const result = await confirm(
      actor,
      token,
      file,
      request.headers.get('X-Import-Action') ?? 'draft',
    );
    return result.ok
      ? reply(result)
      : reply({ error: result.message }, 'refreshPreview' in result ? 409 : 503);
  } catch (error) {
    if (error instanceof WorkbookError) return reply({ error: error.message }, 400);
    return reply({ error: 'Could not process the import. Check the result before retrying.' }, 500);
  }
}
