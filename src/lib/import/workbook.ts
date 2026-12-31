import 'server-only';
import { readSheet } from 'read-excel-file/node';
import { SaxesParser } from 'saxes';
import { storedArchive, unpack, WorkbookError } from './archive';

const worksheet = 'xl/worksheets/sheet1.xml';
function inspect(parts: Map<string, Buffer>, name: string, last: string) {
  const hidden = new Set<number>();
  const issues = new Map<number, Set<string>>();
  let row = 0;
  let column = '';
  let sheets = 0;
  let sheetId: string | undefined;
  let relationId: string | undefined;
  let elements = 0;
  let epoch1904 = false;
  const numbers = new Map<string, number>();
  let numeric = false,
    reading = false,
    raw = '';

  function flag(message: string) {
    const errors = issues.get(row) ?? new Set<string>();
    errors.add(message);
    issues.set(row, errors);
  }

  for (const [path, bytes] of parts) {
    if (path.startsWith('xl/worksheets/') && path.endsWith('.xml') && path !== worksheet)
      throw new WorkbookError('Use a single ' + name + ' worksheet.');
    const parser = new SaxesParser({ xmlns: true });
    let depth = 0;
    parser.on('doctype', () => {
      throw new WorkbookError('Document types are unsupported.');
    });
    parser.on('text', (text) => {
      if (reading) raw += text;
    });
    parser.on('closetag', ({ local }) => {
      if (reading && local === 'v') {
        numbers.set(column + row, Number(raw));
        reading = false;
      }
      depth--;
    });
    parser.on('opentag', ({ local, attributes }) => {
      if (++depth > 64 || ++elements > 50000) throw new WorkbookError('Workbook is too complex.');
      const value = (key: string) => attributes[key]?.value ?? '';
      if (
        [
          'sheetProtection',
          'workbookProtection',
          'externalReference',
          'mergeCell',
          'oleObject',
        ].includes(local) ||
        /macroEnabled|vbaProject|macrosheet/i.test(value('ContentType')) ||
        (local === 'Relationship' &&
          (/externalLink/i.test(value('Type')) ||
            (/external/i.test(value('TargetMode')) &&
              !(value('Type').endsWith('/hyperlink') && /^mailto:/i.test(value('Target'))))))
      ) {
        throw new WorkbookError(
          'Use an unprotected template without external links, macros or merged cells.',
        );
      }
      if (path === 'xl/workbook.xml' && local === 'sheet') {
        sheets++;
        sheetId = value('r:id');
        if (value('name') !== name || !['', 'visible'].includes(value('state')))
          throw new WorkbookError('Use one visible worksheet named ' + name + '.');
      }
      if (
        path === 'xl/_rels/workbook.xml.rels' &&
        local === 'Relationship' &&
        value('Type').endsWith('/worksheet')
      ) {
        if (
          relationId !== undefined ||
          !['worksheets/sheet1.xml', '/xl/worksheets/sheet1.xml'].includes(value('Target'))
        )
          throw new WorkbookError('Use the original ' + name + ' worksheet.');
        relationId = value('Id');
      }
      if (path === 'xl/workbook.xml' && local === 'workbookPr')
        epoch1904 = ['1', 'true'].includes(value('date1904'));
      if (path !== worksheet) return;
      if (local === 'v' && numeric) {
        reading = true;
        raw = '';
      }
      if (
        local === 'dimension' &&
        name === 'Work Orders' &&
        value('ref')
          .split(':')
          .some((ref) => !/^([A-I])([1-9]\d{0,3})$/.test(ref) || Number(ref.slice(1)) > 1001)
      )
        throw new WorkbookError('Use only A1 through I1001.');
      if (local === 'row') {
        const position = Number(value('r'));
        if (
          String(position) !== value('r') ||
          !Number.isInteger(position) ||
          position <= row ||
          position > 1001
        )
          throw new WorkbookError('Use ordered worksheet rows 1 through 1001.');
        row = position;
        column = '';
        if (['true', '1'].includes(value('hidden')) || value('ht') === '0') hidden.add(row);
      }
      if (local === 'c') {
        const ref = value('r');
        const letter = ref.charAt(0);
        if (!row || !(letter >= 'A' && letter <= last) || letter <= column || ref !== letter + row)
          throw new WorkbookError('Use only template columns A through ' + last + ' in order.');
        column = letter;
        numeric = ['', 'n'].includes(value('t'));
        if (name === 'Work Orders' && !numeric && !['s', 'inlineStr'].includes(value('t')))
          flag('Unsupported cell type.');
        if (['e', 'str'].includes(value('t'))) flag('Use plain text cells.');
      }
      if (local === 'f') flag('Replace formulas with plain text.');
    });
    parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close();
  }
  if (
    !parts.has('[Content_Types].xml') ||
    !parts.has(worksheet) ||
    sheets !== 1 ||
    !sheetId ||
    sheetId !== relationId
  )
    throw new WorkbookError('Use a single ' + name + ' worksheet in the Workforce template.');
  return { hidden, issues, numbers, epoch1904 };
}

export async function readWorkbook(file: Buffer, name: string, last: string) {
  const parts = await unpack(file);
  const inspection = inspect(parts, name, last);
  return { ...inspection, data: await readSheet(storedArchive(parts), name) };
}
