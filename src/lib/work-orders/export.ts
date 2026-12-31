import 'server-only';
import { readSnapshot } from '../directory-read';
import type { z } from 'zod';
import { db } from '@/lib/db';
import { compressedArchive, unpack, workbookByteLimit } from '@/lib/import/archive';
import { templateNameKey } from '@/lib/templates/validation';
import { exportDefinitions } from './queries';
import { type exportSchema, workbookRowLimit } from './validation';
import { orderTemplate, parseOrders, workbookColumns } from './import/workbook';

export class ExportError extends Error {}
const keys = Object.keys(workbookColumns) as (keyof typeof workbookColumns)[];

export function cell(value: string | number | null, ref: string, style = 0) {
  if (value === null || value === '') return '';
  const attrs = 'r="' + ref + '"' + (style ? ' s="' + style + '"' : '');
  if (typeof value === 'number') return '<c ' + attrs + ' t="n"><v>' + value + '</v></c>';
  // Excel interprets _xHHHH_ escapes even in literal strings. Encode their leading underscore.
  const text = value
    .replace(/_(?=x[\da-fA-F]{4}_)/g, '_x005F_')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#13;');
  return '<c ' + attrs + ' t="inlineStr"><is><t xml:space="preserve">' + text + '</t></is></c>';
}

export async function exportWorkbook(filters: z.infer<typeof exportSchema>) {
  const { count, orders } = await readSnapshot(db, (tx) => exportDefinitions(tx, filters));
  if (!count) throw new ExportError('No matching work orders to export.');
  if (count > workbookRowLimit)
    throw new ExportError(
      'Export supports up to ' +
        workbookRowLimit +
        ' work orders. Please narrow your search or filters.',
    );
  const unsafe = orders.filter(
    ({ template }) => !template?.name || templateNameKey(template.name) !== template.key,
  );
  if (unsafe.length)
    throw new ExportError(
      'Please review the template association for ' +
        unsafe.map((o) => o.referenceNumber).join(', ') +
        '.',
    );
  const definitions = orders.map((o) => ({ ...o, template: o.template!.name! }));
  const parts = await unpack(await orderTemplate());
  const path = 'xl/worksheets/sheet1.xml';
  const sheet = parts.get(path)!.toString('utf8');
  const rows = definitions.map((order, index) => {
    const n = index + 2;
    const cells = keys.map((key, i) => cell(order[key], String.fromCharCode(65 + i) + n));
    return '<row r="' + n + '">' + cells.join('') + '</row>';
  });
  // Only edit the trusted, bundled template. A callback keeps dollar sequences literal.
  parts.set(path, Buffer.from(sheet.replace('</sheetData>', () => rows.join('') + '</sheetData>')));
  const file = compressedArchive(parts);
  if (file.length > workbookByteLimit)
    throw new ExportError(
      'The workbook exceeds the 1 MiB limit. Please narrow your search or filters.',
    );
  const parsed = await parseOrders(file);
  if (parsed.length !== count) throw new ExportError('The workbook could not be verified.');
  parsed.forEach(({ fields, template, errors }, index) => {
    const actual = { ...fields, template };
    const source = definitions[index]!;
    if (errors.length || keys.some((key) => actual[key] !== (source[key] ?? '')))
      throw new ExportError(
        'The workbook cannot preserve all values for ' +
          source.referenceNumber +
          '. Please review the work order.',
      );
  });
  return { file, count, warnings: orders.filter((o) => !o.template?.available).length };
}
