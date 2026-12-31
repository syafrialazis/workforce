import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requireAdministrator } from '@/lib/auth/authorization';

export async function GET() {
  await requireAdministrator();
  const file = await readFile(
    join(process.cwd(), 'src/lib/users/import/workforce-user-import.xlsx'),
  );
  return new Response(new Uint8Array(file), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="workforce-user-import.xlsx"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
