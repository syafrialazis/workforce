import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { WorkOrderForm, type Content, type Options } from './_components/work-order-form';
vi.mock('../templates/actions', () => ({ fetchVersion: vi.fn() }));
const current = {
  id: 'v2',
  templateId: 'template',
  name: 'Inspection',
  version: 2,
  publishedAt: new Date('2026-01-01'),
  fieldCount: 3,
  requiredCount: 1,
};
const content: Content = {
  title: 'Pump',
  instructions: null,
  location: null,
  targetAsset: null,
  priority: 'NORMAL',
  dueDate: '2020-01-01',
  templateId: 'template',
  templateVersionId: 'v1',
};
const draft = {
  id: 'id',
  revision: 1,
  referenceNumber: 'WO-202612-000001',
  templateVersion: { ...current, id: 'v1', version: 1 },
  templateActive: true,
  content: { ...content, latitude: null, longitude: null },
};
function render(options: Options, value = content) {
  return renderToStaticMarkup(
    createElement(WorkOrderForm, {
      value,
      options,
      errors: { title: 'Enter a work order title.' },
      zone: 'Asia/Jakarta',
      change: vi.fn(),
    }),
  );
}
it('locks the original template and closes scope editing after assignment', () => {
  for (const scopeEditable of [true, false]) {
    const html = render({ templates: [], draft, scopeEditable }, draft.content);
    expect(html).toContain('Version 1');
    expect(html).not.toContain('work-order-templateId');
    expect(html.includes('Add coordinates')).toBe(scopeEditable);
    const point = render(
      { templates: [], draft, scopeEditable },
      {
        ...draft.content,
        latitude: 1,
        longitude: 2,
      },
    );
    expect(point.includes('Remove coordinates')).toBe(scopeEditable);
    expect(point.includes('Edit coordinates')).toBe(scopeEditable);
    expect(html.includes('readOnly=""')).toBe(!scopeEditable);
    expect(html).toContain('work-order-dueDate');
    expect(html).toContain('work-order-priority');
  }
});

it('groups editable fields in the same order as work order details', () => {
  const html = render({ templates: [current], draft });
  const sections = Array.from(html.matchAll(/<section[^>]*>.*?<\/section>/gs), ([section]) => ({
    heading: section.match(/<h3[^>]*>(.*?)<\/h3>/)?.[1],
    fields: Array.from(section.matchAll(/<label[^>]*for="work-order-([^"]+)"/g), ([, key]) => key),
  }));
  expect(sections).toEqual([
    { heading: undefined, fields: ['title', 'priority', 'instructions'] },
    { heading: 'General information', fields: ['targetAsset', 'location', 'dueDate'] },
    { heading: 'Work order template', fields: ['templateId'] },
  ]);
  const marked = Array.from(
    html.matchAll(
      /<label[^>]*for="work-order-([^"]+)"[^>]*>[^<]+<span[^>]*text-red-700[^>]*> \*<\/span>/g,
    ),
    ([, key]) => key,
  );
  expect(marked).toEqual(['title', 'priority', 'templateId']);
  expect(html).not.toContain('(optional)');
});

it('uses labeled controls, linked validation, date warnings and non-submitting preview buttons', () => {
  const html = render(
    { draft: null, creationRequestId: crypto.randomUUID(), templates: [current] },
    { ...content, templateVersionId: 'v2' },
  );
  for (const key of [
    'title',
    'templateId',
    'priority',
    'instructions',
    'targetAsset',
    'location',
    'dueDate',
  ]) {
    expect(html).toContain('for="work-order-' + key + '"');
    expect(html).toContain('id="work-order-' + key + '"');
  }
  expect(html).toContain('aria-describedby="error-title"');
  expect(html).toContain('The selected due date is in the past.');
  expect(html).toContain('Latest published version');
  expect(html).toMatch(
    /3 fields · 1 required · <button[^>]*type="button"[^>]*aria-label="Preview v2"[^>]*>Preview<\/button>/,
  );
});
it('keeps the saved version visible until the administrator explicitly changes it', () => {
  const html = render({ templates: [current], draft });
  expect(html).toContain('Inspection · Version 1');
  expect(html).toContain('Preview v1');
  expect(html).toMatch(/<button[^>]*type="button"[^>]*><svg[^]*?Preview v2/);
  expect(html).toContain('Use version 2');
  expect(html).not.toContain('Latest published version');
});
it('retains historical preview when a template is inactive', () => {
  const html = render({ draft: { ...draft, templateActive: false }, templates: [] });
  expect(html).toContain('for="work-order-templateId">Template</label>');
  expect(html).toContain('This template is inactive.');
  expect(html).toContain('Preview v1');
  expect(html).not.toContain('Use version');
});

it('offers optional coordinates below location and summarizes saved points', () => {
  const html = render({ templates: [current], draft });
  expect(html.indexOf('Add coordinates')).toBeGreaterThan(html.indexOf('work-order-location'));
  const saved = render(
    { templates: [current], draft },
    { ...content, latitude: 0, longitude: 106.8 },
  );
  expect(saved).toContain('0.000000, 106.800000');
  expect(saved).toContain('Edit coordinates');
  expect(saved).toContain('Remove coordinates');
  for (const [markup, action] of [
    [html, 'Add'],
    [saved, 'Edit'],
    [saved, 'Remove'],
  ] as const) {
    const control = markup.match(
      new RegExp('<button([^>]*)>' + action + ' coordinates</button>'),
    )?.[1];
    expect(control).toContain('type="button"');
    expect(control).toContain('p-0');
    expect(control).toContain('text-primary');
    expect(control).toContain('hover:underline');
  }
});
