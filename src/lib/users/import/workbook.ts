import { readWorkbook } from '@/lib/import/workbook';
import { WorkbookError } from './archive';
const headers = ['full name', 'email', 'role'];

export type ImportRow = {
  rowNumber: number;
  name: string;
  email: string;
  role: string;
  issues: string[];
};

export async function readUserWorkbook(filename: string, file: Buffer): Promise<ImportRow[]> {
  if (!/\.xlsx$/i.test(filename)) throw new WorkbookError('Choose an .xlsx file.');
  try {
    const { hidden, issues, data } = await readWorkbook(file, 'Users', 'C');
    const titles =
      data[0]?.map((cell) => (typeof cell === 'string' ? cell.trim().toLowerCase() : '')) ?? [];
    const indexes = headers.map((header) => titles.indexOf(header));
    if (hidden.has(1) || issues.has(1) || indexes.includes(-1) || titles.length !== 3)
      throw new WorkbookError('Row 1 must contain Full Name, Email and Role exactly once.');
    const rows: ImportRow[] = [];
    const lastRow = Math.max(data.length, ...issues.keys());
    for (let rowNumber = 2; rowNumber <= lastRow; rowNumber++) {
      const cells = data[rowNumber - 1] ?? [];
      const errors = issues.get(rowNumber) ?? new Set<string>();
      function text(index: number) {
        const cell = cells[index];
        if (cell == null) return '';
        if (typeof cell === 'string') return cell.trim();
        errors.add('Use plain text cells.');
        return '';
      }
      const [name = '', email = '', role = ''] = indexes.map(text);
      if (!name && !email && !role && !errors.size) continue;
      if (hidden.has(rowNumber)) errors.add('Please unhide row(s) before importing.');
      if (rows.length === 100) throw new WorkbookError('Use at most 100 nonempty data rows.');
      rows.push({ rowNumber, name, email, role, issues: [...errors] });
    }
    if (!rows.length) throw new WorkbookError('Add at least one user below the headers.');
    return rows;
  } catch (error) {
    if (error instanceof WorkbookError) throw error;
    throw new WorkbookError('Cannot read this workbook. Save a fresh copy of the .xlsx template.');
  }
}
