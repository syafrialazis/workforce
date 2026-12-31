import { expect, it, vi } from 'vitest';
import { evidenceType } from './evidence-format';
import type { FileSettings } from '@/lib/templates/file-validation';
vi.mock('server-only', () => ({}));
const field: FileSettings = {
  type: 'file',
  label: 'Test',
  required: true,
  id: crypto.randomUUID(),
  allowedTypes: ['jpeg', 'heic', 'png', 'pdf'],
  maxSizeBytes: 10 * 1024 * 1024,
};
const jpeg = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z',
  'base64',
);
const header = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
const pages = '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n';
const pdf = Buffer.from(
  header +
    pages +
    'xref\n0 3\n0000000000 65535 f \n0000000009 00000 n \n' +
    String(header.length).padStart(10, '0') +
    ' 00000 n \ntrailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n' +
    (header.length + pages.length) +
    '\n%%EOF',
);
function box(name: string, content: string | Buffer) {
  const bytes = Buffer.concat([Buffer.from('0000' + name), Buffer.from(content)]);
  bytes.writeUInt32BE(bytes.length);
  return bytes;
}
// Synthetic container exercises box validation without depending on a HEVC decoder.
const heic = Buffer.concat([
  box('ftyp', 'heic0000mif1'),
  box(
    'meta',
    Buffer.concat([
      Buffer.alloc(4),
      box('pitm', Buffer.alloc(6)),
      box('iloc', Buffer.alloc(8)),
      box('iinf', Buffer.alloc(6)),
      box(
        'iprp',
        box('ipco', Buffer.concat([box('hvcC', Buffer.alloc(23)), box('ispe', Buffer.alloc(12))])),
      ),
    ]),
  ),
  box('mdat', 'payload'),
]);
it.each([
  ['test.jpg', 'image/jpeg', jpeg],
  ['test.pdf', 'application/pdf', pdf],
  ['test.heic', 'image/heic', heic],
] as const)('checks format, extension, field and truncation for %s', (name, mime, bytes) => {
  expect(evidenceType(field, name, mime, bytes)).toBe(mime);
  expect(evidenceType(field, name, mime, bytes.subarray(0, -3))).toBeNull();
  expect(evidenceType(field, name + '.png', mime, bytes)).toBeNull();
  expect(evidenceType({ ...field, allowedTypes: ['png'] }, name, mime, bytes)).toBeNull();
  expect(evidenceType(field, name, mime, Buffer.from('plain text'))).toBeNull();
});
