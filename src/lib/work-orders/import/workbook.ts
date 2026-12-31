import 'server-only';
import { readWorkbook } from '@/lib/import/workbook';
import { WorkbookError } from '@/lib/import/archive';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { workbookRowLimit } from '../validation';

export function orderTemplate() {
  return readFile(join(process.cwd(), 'src/lib/work-orders/import/work-order-import.xlsx'));
}
export const workbookColumns = {
  title: 'title',
  template: 'template',
  priority: 'priority',
  targetAsset: 'target asset',
  location: 'location',
  instructions: 'instructions',
  dueDate: 'due date',
  latitude: 'latitude',
  longitude: 'longitude',
} as const;
const headers = Object.values(workbookColumns);

export async function parseOrders(file: Buffer) {
  try {
    const { data, issues, hidden, numbers, epoch1904 } = await readWorkbook(
      file,
      'Work Orders',
      'I',
    );
    const titles =
      data[0]?.map((v) =>
        typeof v === 'string'
          ? v
              .trim()
              .toLowerCase()
              .replace(/\s*\*$/, '')
          : '',
      ) ?? [];
    const index = headers.map((h) => titles.indexOf(h));
    if (hidden.has(1) || issues.has(1) || titles.length !== headers.length || index.includes(-1))
      throw new WorkbookError('Please confirm the file headings.');
    const rows = [];
    const last = Math.max(data.length, ...issues.keys());
    for (let row = 2; row <= last; row++) {
      const cells = data[row - 1] ?? [];
      const errors = issues.get(row) ?? new Set<string>();
      if (!errors.size && !cells.some((v) => v != null && String(v).trim())) continue;
      if (rows.length >= workbookRowLimit)
        throw new WorkbookError('Use at most 100 nonempty rows.');
      if (hidden.has(row)) errors.add('Unhide this row.');
      function value(i: 7 | 8): string | number;
      function value(i: 0 | 1 | 2 | 3 | 4 | 5 | 6): string;
      function value(i: number) {
        const col = index[i]!;
        const v = cells[col];
        if (v == null) return '';
        if (typeof v === 'string') {
          if (v.length > 5000) {
            errors.add(headers[i] + ': maximum 5,000 characters.');
            return '';
          }
          return v.trim();
        }
        if (i >= 7 && typeof v === 'number' && Number.isFinite(v)) return v;
        if (i === 6 && v instanceof Date) {
          const serial = numbers.get('ABCDEFGHI'[col]! + row);
          if (
            serial !== undefined &&
            Number.isInteger(serial) &&
            serial >= (epoch1904 ? 0 : 1) &&
            (epoch1904 || serial !== 60) &&
            Number.isFinite(v.getTime())
          )
            return v.toISOString().slice(0, 10);
        }
        errors.add(
          i === 6
            ? 'Due date: use YYYY-MM-DD or a date without time.'
            : headers[i] + ': unsupported cell type.',
        );
        return '';
      }
      rows.push({
        row,
        template: value(1),
        fields: {
          title: value(0),
          priority: value(2).toUpperCase(),
          targetAsset: value(3),
          location: value(4),
          instructions: value(5),
          dueDate: value(6),
          latitude: value(7),
          longitude: value(8),
        },
        errors: [...errors],
      });
    }
    if (!rows.length) throw new WorkbookError('Add at least one work order.');
    return rows;
  } catch (error) {
    if (error instanceof WorkbookError) throw error;
    throw new WorkbookError('Cannot read this workbook.');
  }
}
export type Rows = Awaited<ReturnType<typeof parseOrders>>;
