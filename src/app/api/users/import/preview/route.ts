import { upload, reply } from '@/lib/import/upload';
import { createHash } from 'node:crypto';
import { getCurrentUser } from '@/lib/auth/authorization';
import { authEnvironment } from '@/lib/auth/environment';
import { WorkbookError } from '@/lib/users/import/archive';
import { previewUsers } from '@/lib/users/import/preview';
import { readUserWorkbook } from '@/lib/users/import/workbook';

export async function POST(request: Request) {
  if (request.headers.get('origin') !== authEnvironment.parse(process.env).NEXTAUTH_URL)
    return reply({ error: 'Invalid request origin.' }, 403);
  const user = await getCurrentUser();
  if (user?.role !== 'ADMIN')
    return reply({ error: 'Sign in as an administrator.' }, user ? 403 : 401);
  try {
    const file = await upload(request);
    if (file instanceof Response) return file;
    const rows = await readUserWorkbook('users.xlsx', file);
    const response = reply({ rows: await previewUsers(rows) });
    response.headers.set('X-Workbook-Digest', createHash('sha256').update(file).digest('hex'));
    return response;
  } catch (error) {
    if (error instanceof WorkbookError) return reply({ error: error.message }, 400);
    return reply({ error: 'Could not check the workbook. Try again.' }, 500);
  }
}
