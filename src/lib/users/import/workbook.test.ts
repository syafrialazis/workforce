import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { GET } from '@/app/api/users/import/template/route';
import { requireAdministrator } from '@/lib/auth/authorization';
import { roleLabels } from '../validation';
import { storedArchive, unpack, WorkbookError } from './archive';
import { readUserWorkbook } from './workbook';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/authorization', () => ({ requireAdministrator: vi.fn() }));

const template = readFileSync('src/lib/users/import/workforce-user-import.xlsx');
const sheet = 'xl/worksheets/sheet1.xml';
const parse = (file: Buffer) => readUserWorkbook('users.XLSX', file);
async function fixture(rows: string, change = (xml: string) => xml) {
  const parts = await unpack(template);
  const xml = parts
    .get(sheet)!
    .toString()
    .replace('</sheetData>', rows + '</sheetData>');
  parts.set(sheet, Buffer.from(change(xml)));
  return storedArchive(parts);
}
function row(n: number) {
  return (
    '<row r="' +
    n +
    '">' +
    ['Ada', 'ada@example.org', 'ADMIN']
      .map((v, i) => '<c r="' + 'ABC'[i] + n + '" t="inlineStr"><is><t>' + v + '</t></is></c>')
      .join('') +
    '</row>'
  );
}

it('guards the download and returns the private static template', async () => {
  vi.mocked(requireAdministrator).mockRejectedValueOnce(new Error('denied'));
  await expect(GET()).rejects.toThrow('denied');
  const response = await GET();
  expect(requireAdministrator).toHaveBeenCalledTimes(2);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('content-disposition')).toContain('attachment');
  expect(Buffer.from(await response.arrayBuffer())).toEqual(template);
  const xml = (await unpack(template)).get(sheet)!.toString();
  expect(xml).toContain('"' + Object.keys(roleLabels).join(',') + '"');
  expect(xml).toContain('state="frozen"');
  await expect(parse(template)).rejects.toThrow('at least one');
});
it('preserves gaps, duplicate rows and supplied roles', async () => {
  const rows = await parse(await fixture(row(3) + row(1001)));
  expect(rows.map((r) => r.rowNumber)).toEqual([3, 1001]);
  expect(rows[0]).toEqual({
    rowNumber: 3,
    name: 'Ada',
    email: 'ada@example.org',
    role: 'ADMIN',
    issues: [],
  });
});
it('matches normalized headers in any order', async () => {
  const file = await fixture(row(2), (xml) =>
    xml.replace('Full Name', ' ROLE ').replace('>Role<', '>full name<'),
  );
  expect((await parse(file))[0]).toMatchObject({ name: 'ADMIN', role: 'Ada' });
});
it('isolates hidden rows, numbers and formulas including missing or cached results', async () => {
  const file = await fixture(
    row(2) +
      row(3).replace('<row ', '<row hidden="1" ') +
      '<row r="4"><c r="A4"><v>42</v></c></row><row r="5"><c r="C5" t="str"><f>"ADMIN"</f><v>ADMIN</v></c></row><row r="6"><c r="B6"><f>1+1</f></c></row>',
  );
  const rows = await parse(file);
  expect(rows.map((r) => r.issues.length > 0)).toEqual([false, true, true, true, true]);
});
it('caps nonempty rows at 100', async () => {
  const rows = Array.from({ length: 100 }, (_, i) => row(i + 2)).join('');
  expect(await parse(await fixture(rows))).toHaveLength(100);
  await expect(parse(await fixture(rows + row(102)))).rejects.toThrow('100 nonempty');
});
it.each([
  ['Full Name', 'Email'],
  ['Email', 'Password'],
  ['C2', 'D2'],
  ['C2', 'A2'],
  ['<sheetData>', '<sheetProtection/><sheetData>'],
  ['<worksheet ', '<!DOCTYPE worksheet><worksheet '],
  ['r="2"', 'r="1002"'],
])('rejects invalid worksheet content %s with %s', async (from, to) => {
  await expect(parse(await fixture(row(2), (xml) => xml.replace(from, to)))).rejects.toBeInstanceOf(
    WorkbookError,
  );
});
it('checks printer settings integrity and excludes the binary from user imports', async () => {
  const parts = await unpack(await fixture(row(2)));
  const name = 'xl/printerSettings/printerSettings1.bin';
  const payload = Buffer.from([0xff, 0x00, 0x81, 0x42, 0x39, 0xf7]);
  parts.set(name, payload);
  const file = storedArchive(parts);
  expect((await unpack(file)).has(name)).toBe(false);
  expect(await parse(file)).toMatchObject([{ rowNumber: 2, name: 'Ada', issues: [] }]);
  file.writeUInt8(0, file.indexOf(payload));
  await expect(unpack(file)).rejects.toThrow('Damaged workbook');
});
it('rejects macros, external references, extra sheets and malformed files', async () => {
  for (const name of [
    'xl/printerSettings/other.bin',
    'xl/printerSettings/printerSettings1.bin.exe',
    'xl/embeddings/printerSettings1.bin',
    'xl/printerSettings1.bin',
    'xl/vbaProject.bin',
    'xl/externalLinks/externalLink1.xml',
    'xl/worksheets/sheet2.xml',
    '../invalid.xml',
  ]) {
    const parts = await unpack(template);
    parts.set(name, Buffer.from('<worksheet/>'));
    await expect(parse(storedArchive(parts))).rejects.toBeInstanceOf(WorkbookError);
  }
  await expect(parse(Buffer.from('invalid'))).rejects.toThrow('Cannot read');
  await expect(readUserWorkbook('users.xlsm', template)).rejects.toThrow('xlsx');
  await expect(parse(Buffer.alloc(1024 * 1024 + 1))).rejects.toThrow('1 MiB');
  const oversized = await fixture(row(2));
  const central = oversized.indexOf(Buffer.from('PK\x01\x02'));
  oversized.writeUInt32LE(11 * 1024 * 1024, central + 24);
  oversized.writeUInt16LE(8, central + 10);
  await expect(parse(oversized)).rejects.toThrow('10 MiB');
});
it('reads shared strings and skips blank rows without collapsing row numbers', async () => {
  const parts = await unpack(
    await fixture('<row r="2"/><row r="4"><c r="A4" t="s"><v>0</v></c></row>'),
  );
  const ns = 'http://schemas.openxmlformats.org/';
  const rels = 'xl/_rels/workbook.xml.rels';
  parts.set(
    rels,
    Buffer.from(
      parts
        .get(rels)!
        .toString()
        .replace(
          '</Relationships>',
          '<Relationship Id="rId3" Type="' +
            ns +
            'officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
        ),
    ),
  );
  parts.set(
    'xl/sharedStrings.xml',
    Buffer.from(
      '<sst xmlns="' + ns + 'spreadsheetml/2006/main"><si><t>Ada &amp; May</t></si></sst>',
    ),
  );
  expect(await parse(storedArchive(parts))).toEqual([
    { rowNumber: 4, name: 'Ada & May', email: '', role: '', issues: [] },
  ]);
});
