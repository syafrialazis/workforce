import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth/authorization';
import { authEnvironment } from '@/lib/auth/environment';
import { WorkbookError } from '@/lib/users/import/archive';
import { importUsers } from '@/lib/users/mutations';

const confirmation = z.strictObject({
  password: z.string().min(1).max(256),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  selected: z.array(z.number().int().min(2).max(1001)).min(1).max(100),
});

function reply(data: unknown, status: number) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  if (request.headers.get('origin') !== authEnvironment.parse(process.env).NEXTAUTH_URL)
    return reply({ error: 'Invalid request origin.' }, 403);
  const user = await getCurrentUser();
  if (user?.role !== 'ADMIN')
    return reply({ error: 'Sign in as an administrator.' }, user ? 403 : 401);
  const type = request.headers.get('content-type');
  if (!type?.startsWith('multipart/form-data;'))
    return reply({ error: 'Choose an .xlsx file.' }, 415);
  const reader = request.body?.getReader();
  const invalid = { error: 'Preview the workbook again and enter your password.' };
  if (!reader) return reply(invalid, 400);
  let file: Buffer;
  let details: z.infer<typeof confirmation>;
  try {
    // Bound the multipart body before decoding it, including chunked uploads.
    const bytes = new Uint8Array(1024 * 1024 + 4096);
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        void reader.cancel();
        return reply({ error: 'Use a workbook of at most 1 MiB.' }, 413);
      }
      bytes.set(value, size);
      size += value.length;
    }
    const form = await new Response(bytes.subarray(0, size), {
      headers: { 'Content-Type': type },
    }).formData();
    const upload = form.get('file');
    const metadata = form.get('confirmation');
    if (
      !(upload instanceof File) ||
      !upload.name.toLowerCase().endsWith('.xlsx') ||
      typeof metadata !== 'string' ||
      metadata.length > 4096
    )
      return reply(invalid, 400);
    details = confirmation.parse(JSON.parse(metadata));
    file = Buffer.from(await upload.arrayBuffer());
    if (createHash('sha256').update(file).digest('hex') !== details.digest)
      return reply({ error: 'The workbook changed. Preview it again.' }, 409);
  } catch {
    return reply(invalid, 400);
  }
  try {
    const result = await importUsers(file, details.selected, details.password, request.signal);
    return reply(result.rows ? { rows: result.rows } : { error: result.error }, result.status);
  } catch (error) {
    if (error instanceof WorkbookError) return reply({ error: error.message }, 400);
    return reply({ error: 'Import interrupted. Check the directory before retrying.' }, 500);
  }
}
