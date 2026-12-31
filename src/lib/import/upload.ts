import 'server-only';
import { workbookByteLimit } from './archive';
export const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
export async function upload(request: Request) {
  if (request.headers.get('content-type') !== mime)
    return reply({ error: 'Choose an .xlsx file.' }, 415);
  return readBody(request, workbookByteLimit, 'Use a workbook of at most 1 MiB.');
}

export async function readBody(request: Request, limit: number, tooLarge: string) {
  const reader = request.body?.getReader();
  if (!reader) return reply({ error: 'Missing request body.' }, 400);

  const bytes = Buffer.alloc(limit);
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (size + value.length > bytes.length) {
      void reader.cancel();
      return reply({ error: tooLarge }, 413);
    }
    bytes.set(value, size);
    size += value.length;
  }
  const file = bytes.subarray(0, size);
  return file;
}
