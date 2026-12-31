import type { ImportRow } from './workbook';

export type ReportRow = ImportRow & { warning: string };
export const reportColumns = {
  rowNumber: 'Excel Row',
  name: 'Name and Email',
  role: 'Role',
  status: 'Status',
};
export type ReportSort = keyof typeof reportColumns;

export type TableRowData = ImportRow & { warning?: string };

export function resultStatus(row: ImportRow, preview = false) {
  if (row.issues.length) return 'Failed';
  return preview ? 'Ready' : 'Success';
}

export function reportSummary(rows: ReportRow[]) {
  const failed = rows.filter((row) => row.issues.length).length;
  const warnings = rows.filter((row) => !row.issues.length && row.warning).length;
  return { total: rows.length, success: rows.length - failed, failed, warnings };
}

export function reportRows(
  rows: TableRowData[],
  search: string,
  status: string,
  sort: ReportSort,
  descending: boolean,
  preview = false,
) {
  const query = search.trim().toLowerCase();
  const matches = rows.filter((row) => {
    const included =
      status === 'all' ||
      status === resultStatus(row, preview) ||
      (status === 'warning' && row.warning && !row.issues.length);
    if (!included) return false;
    const details = row.issues.length
      ? row.issues
      : preview
        ? ['No issue found']
        : row.warning
          ? ['Email warning', row.warning]
          : ['Invitation sent successfully.'];
    return [
      String(row.rowNumber),
      row.name,
      row.email,
      row.role,
      resultStatus(row, preview),
      ...details,
    ].some((value) => value.toLowerCase().includes(query));
  });
  return matches.sort((a, b) => {
    const value = (row: TableRowData) =>
      sort === 'status' ? resultStatus(row, preview) : String(row[sort]);
    const order =
      sort === 'rowNumber'
        ? a.rowNumber - b.rowNumber
        : value(a).localeCompare(value(b), 'en', { sensitivity: 'base' });
    return (descending ? -order : order) || a.rowNumber - b.rowNumber;
  });
}

export function reportPage(matches: TableRowData[], page: number, limit: number) {
  const pages = Math.max(1, Math.ceil(matches.length / limit));
  const start = (page - 1) * limit;
  return { pages, start, visible: matches.slice(start, start + limit) };
}
