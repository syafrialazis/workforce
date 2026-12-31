import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { TablePagination } from './table-controls';

function pagination(page: number, pages: number, disablePaging = false) {
  return renderToStaticMarkup(
    createElement(TablePagination, {
      label: 'Import table pagination',
      limitLabel: 'Import rows per page',
      page,
      pages,
      limit: 10,
      disablePaging,
      onPage: vi.fn(),
      onLimit: vi.fn(),
      children: 'Record summary',
    }),
  );
}

it.each([
  [1, 1, true, true],
  [1, 3, true, false],
  [2, 3, false, false],
  [3, 3, false, true],
] as const)('shows page %i of %i and respects page boundaries', (page, pages, previous, next) => {
  const html = pagination(page, pages);
  expect(html).toContain('Record summary');
  expect(html).toContain('aria-label="Import rows per page"');
  expect(html).toContain('aria-label="Import table pagination"');
  expect(html).toContain(`Page ${page} of ${pages}`);
  for (const [label, disabled] of [
    ['Previous', previous],
    ['Next', next],
  ] as const) {
    const button = html.match(new RegExp('<button[^>]*aria-label="' + label + ' page"[^>]*>'))?.[0];
    expect(button).toBeDefined();
    expect(button?.includes(' disabled=""')).toBe(disabled);
  }
});
it('blocks both arrows during a pending search', () => {
  expect(pagination(2, 3, true).match(/<button[^>]* disabled=""[^>]*>/g)).toHaveLength(2);
});
