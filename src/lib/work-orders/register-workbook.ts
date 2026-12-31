import 'server-only';
import { compressedArchive } from '@/lib/import/archive';
import { cell } from './export';
import type { RegisterRow } from './register';

const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg = 'http://schemas.openxmlformats.org/package/2006';
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const styles = `<styleSheet xmlns="${main}">
<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
<xf xfId="0" numFmtId="164" applyNumberFormat="1"/><xf xfId="0" numFmtId="165" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function sheet(widths: number[], rows: Buffer[], filter?: string) {
  const cols = widths
    .map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
    .join('');
  return Buffer.concat([
    Buffer.from(
      `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>`,
    ),
    ...rows,
    Buffer.from(
      '</sheetData>' + (filter ? '<autoFilter ref="' + filter + '"/>' : '') + '</worksheet>',
    ),
  ]);
}

function serial(iso: string) {
  const days = Date.parse(iso + 'Z') / 86400000 + 25569;
  // Excel counts a fictitious 1900-02-29.
  return days < 61 ? days - 1 : days;
}

export function registerWorkbook(
  orders: RegisterRow[],
  zone: string,
  info: Record<string, string | number | Date | null>,
) {
  const local = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    dateStyle: 'short',
    timeStyle: 'medium',
    hourCycle: 'h23',
  });
  const keys = Object.keys(orders[0]!) as (keyof RegisterRow)[];
  const wide: Partial<Record<keyof RegisterRow, number>> = {
    Title: 36,
    Instructions: 52,
    Template: 34,
    'Target Asset': 25,
    Location: 32,
    'Worker Email': 36,
    'Reviewer Email': 36,
    Worker: 28,
    Reviewer: 28,
  };
  const widths = keys.map(
    (k) =>
      wide[k] ??
      (k === 'Deadline' || k === 'Latitude' || k === 'Longitude' ? 18 : undefined) ??
      (k.endsWith(' At') ? 24 : Math.max(20, k.length + 4, k === 'Execution Status' ? 26 : 0)),
  );
  const letters = keys.map((_, i) => (i >= 26 ? 'A' : '') + String.fromCharCode(65 + (i % 26)));
  function row(n: number, values: RegisterRow[keyof RegisterRow][], report: boolean) {
    const cells = values.map((value, i) => {
      const ref = letters[i]! + n;
      if (value instanceof Date) return cell(serial(local.format(value).replace(' ', 'T')), ref, 4);
      const key = keys[i]!;
      if (
        report &&
        n > 1 &&
        key === 'Deadline' &&
        typeof value === 'string' &&
        value >= '1900-01-01'
      )
        return cell(serial(value + 'T00:00:00'), ref, 3);
      return cell(
        value ?? null,
        ref,
        n === 1 ? 1 : (!report && i === 1) || (report && wide[key]) ? 2 : 0,
      );
    });
    const height = n === 1 ? ' ht="24" customHeight="1"' : '';
    return Buffer.from('<row r="' + n + '"' + height + '>' + cells.join('') + '</row>');
  }
  const rows = [
    row(1, keys, true),
    ...orders.map((o, i) =>
      row(
        i + 2,
        keys.map((k) => o[k]),
        true,
      ),
    ),
  ];
  const notes = [
    row(1, ['Field', 'Value'], false),
    ...Object.entries(info).map((entry, i) => row(i + 2, entry, false)),
  ];
  const parts = new Map<string, Buffer>();
  parts.set(
    '[Content_Types].xml',
    Buffer.from(`<Types xmlns="${pkg}/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="xml" ContentType="application/xml"/>
 <Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/>
 <Override PartName="/xl/styles.xml" ContentType="${mime}styles+xml"/>
 <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}worksheet+xml"/>
 <Override PartName="/xl/worksheets/sheet2.xml" ContentType="${mime}worksheet+xml"/></Types>`),
  );
  parts.set(
    '_rels/.rels',
    Buffer.from(
      `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
  );
  parts.set(
    'xl/workbook.xml',
    Buffer.from(
      `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Work Orders" sheetId="1" r:id="rId1"/><sheet name="Export Information" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    ),
  );
  parts.set(
    'xl/_rels/workbook.xml.rels',
    Buffer.from(`<Relationships xmlns="${pkg}/relationships">
 <Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>
 <Relationship Id="rId2" Type="${rel}/worksheet" Target="worksheets/sheet2.xml"/>
 <Relationship Id="rId3" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
  );
  parts.set('xl/styles.xml', Buffer.from(styles));
  parts.set('xl/worksheets/sheet1.xml', sheet(widths, rows, 'A1:' + letters.at(-1) + rows.length));
  parts.set('xl/worksheets/sheet2.xml', sheet([26, 82], notes));
  return compressedArchive(parts);
}
