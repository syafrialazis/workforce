import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ImportTable } from '@/app/(protected)/users/_components/import-report';
import { it, expect } from 'vitest';
import { reportPage, resultStatus, reportRows, reportSummary, type ReportRow } from './report';

const rows: ReportRow[] = [
  {
    rowNumber: 10,
    name: 'Jo',
    email: 'jo@example.org',
    role: 'ADMIN',
    issues: [],
    warning: 'Reissue invitation',
  },
  { rowNumber: 2, name: 'Ada', email: 'ada@example.org', role: 'WORKER', issues: [], warning: '' },
  {
    rowNumber: 14,
    name: 'Jo',
    email: 'jo@example.org',
    role: 'INVALID',
    issues: ['Choose a role', 'Duplicate email'],
    warning: '',
  },
];

it('shows the visible range and configured time zone in previews and results', () => {
  for (const preview of [true, false]) {
    for (const [count, label] of [
      [0, '0–0 of 0 users'],
      [1, '1–1 of 1 user'],
      [3, '1–3 of 3 users'],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(ImportTable, { rows: rows.slice(0, count), preview, zone: 'Asia/Jakarta' }),
      );
      expect(html).toContain(label + ' · Asia/Jakarta');
      if (!count) expect(html).toMatch(/colspan="5"/i);
      else {
        expect(html).toContain('Name and Email');
        expect(html).toMatch(/<td[^>]*><p[^>]*>Jo<\/p><p[^>]*>jo@example\.org<\/p><\/td>/);
      }
    }
  }
});

it('counts each row once and keeps email warnings within successful imports', () => {
  expect(reportSummary(rows)).toEqual({ total: 3, success: 2, failed: 1, warnings: 1 });
  expect(reportRows(rows, '', 'Success', 'rowNumber', false)).toEqual([rows[1], rows[0]]);
  expect(reportRows(rows, '', 'warning', 'rowNumber', false)).toEqual([rows[0]]);
});
it('searches the displayed report status, row number, role and details locally', () => {
  const find = (term: string, preview = false) =>
    reportRows(rows, term, 'all', 'rowNumber', false, preview).map((row) => row.rowNumber);
  expect(find('14')).toEqual([14]);
  expect(find('worker')).toEqual([2]);
  expect(find('duplicate email')).toEqual([14]);
  expect(find('email warning')).toEqual([10]);
  expect(find('reissue')).toEqual([10]);
  expect(find('invitation sent')).toEqual([2]);
  expect(find('ready', true)).toEqual([2, 10]);
  expect(find('No issue found', true)).toEqual([2, 10]);
  expect(find('reissue', true)).toEqual([]);
});
it('combines trimmed case-insensitive name or email search with status', () => {
  expect(reportRows(rows, ' JO ', 'Failed', 'name', false)).toEqual([rows[2]]);
  expect(reportRows(rows, 'DA@EX', 'all', 'name', false)).toEqual([rows[1]]);
  expect(reportRows(rows, 'Ada', 'Failed', 'status', false)).toEqual([]);
});
it('sorts numeric Excel positions without changing the source order', () => {
  expect(reportRows(rows, '', 'all', 'rowNumber', false).map((r) => r.rowNumber)).toEqual([
    2, 10, 14,
  ]);
  expect(reportRows(rows, '', 'all', 'rowNumber', true).map((r) => r.rowNumber)).toEqual([
    14, 10, 2,
  ]);
  expect(rows.map((r) => r.rowNumber)).toEqual([10, 2, 14]);
});
it('sorts text and breaks ties by original Excel position', () => {
  expect(reportRows(rows, '', 'all', 'name', true).map((r) => r.rowNumber)).toEqual([10, 14, 2]);
  expect(reportRows(rows, '', 'all', 'role', false).map((r) => r.rowNumber)).toEqual([10, 14, 2]);
  expect(reportRows(rows, '', 'all', 'status', false).map((r) => r.rowNumber)).toEqual([14, 2, 10]);
});
it('handles a completely failed batch', () => {
  const failed = rows.slice(2);
  expect(reportSummary(failed)).toEqual({ total: 1, success: 0, failed: 1, warnings: 0 });
  expect(reportRows(failed, '', 'Success', 'name', false)).toEqual([]);
});

const preview = Array.from({ length: 53 }, (_, index) => ({
  rowNumber: index + 2,
  name: 'User ' + index,
  email: 'user' + index + '@example.org',
  role: 'WORKER',
  issues: index % 5 === 0 ? ['Invalid email'] : [],
}));

it('filters preview rows by validation status and search before paging', () => {
  const failed = reportRows(preview, 'USER', 'Failed', 'rowNumber', true, true);
  expect(failed).toHaveLength(11);
  const { pages, visible } = reportPage(failed, 2, 10);
  expect(pages).toBe(2);
  expect(visible.map((row) => row.rowNumber)).toEqual([2]);
  expect(resultStatus(visible[0]!, true)).toBe('Failed');
  const ready = reportRows(preview, 'USER1@', 'Ready', 'name', false, true);
  expect(ready.map((row) => row.rowNumber)).toEqual([3]);
  expect(resultStatus(ready[0]!, true)).toBe('Ready');
});
it.each([10, 25, 50])('paginates at %i without altering eligible workbook rows', (limit) => {
  const eligible = preview.filter((row) => !row.issues.length).map((row) => row.rowNumber);
  const matches = reportRows(preview, '', 'all', 'rowNumber', true, true);
  const first = reportPage(matches, 1, limit);
  expect(first.visible).toHaveLength(limit);
  expect(first.visible[0]?.rowNumber).toBe(54);
  expect(reportPage(matches, first.pages, limit).visible).toHaveLength(53 % limit);
  expect(preview.filter((row) => !row.issues.length).map((row) => row.rowNumber)).toEqual(eligible);
});
it('shows an empty preview page when filters exclude every row', () => {
  expect(reportPage(reportRows(preview, 'missing', 'Ready', 'status', false, true), 1, 10)).toEqual(
    { pages: 1, start: 0, visible: [] },
  );
});
