import { orderTemplate } from '@/lib/work-orders/import/workbook';
import { evidenceActor } from '@/lib/auth/authorization';
import { mime, reply } from '@/lib/import/upload';
export async function GET() {
  if (!(await evidenceActor('ADMIN')))
    return reply({ error: 'Administrator access required.' }, 403);
  const file = await orderTemplate();
  return new Response(new Uint8Array(file), {
    headers: {
      'Content-Type': mime,
      'Content-Disposition': 'attachment; filename="work-order-import.xlsx"',
      'Cache-Control': 'private, no-store',
    },
  });
}
