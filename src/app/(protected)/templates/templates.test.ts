import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { TemplateEditor } from './_components/template-editor';
import { TemplateForm } from '@/components/templates/template-form';
import { publishSchema } from '@/lib/templates/validation';
import { newOption } from '@/lib/templates/fields';
import { TemplateTable } from './_components/template-table';
import { newField } from '@/lib/templates/fields';
import type { TemplateDraft } from '@/lib/templates/validation';

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('./actions', () => ({ updateTemplate: vi.fn(), fetchTemplates: vi.fn() }));
const draft: TemplateDraft = {
  name: 'Site <inspection>',
  definition: {
    schemaVersion: 1,
    fields: [
      { ...newField(), label: 'ID' },
      { ...newField('file'), label: 'Photo' },
    ],
  },
};
const row = { id: crypto.randomUUID(), revision: 2, isActive: true, draft, published: null };
const published = { ...draft, id: crypto.randomUUID(), version: 1 };
it('limits submitted file controls to downloading the recorded evidence', () => {
  const evidence = {
    zone: 'Asia/Jakarta',
    checkEvidence: vi.fn(),
    orderId: crypto.randomUUID(),
    revision: 2,
    files: [
      {
        fieldId: draft.definition.fields[1]!.id,
        id: crypto.randomUUID(),
        sizeBytes: 20,
        mediaType: 'image/jpeg',
        originalName: 'Site photo.jpg',
        uploadedAt: new Date(),
      },
    ],
    busy: false,
    setBusy: vi.fn(),
    saved: vi.fn(),
    readOnly: true,
  };
  const render = (readOnly: boolean) =>
    renderToStaticMarkup(
      createElement(TemplateForm, {
        definition: draft.definition,
        evidence: { ...evidence, readOnly },
      }),
    );
  expect(render(true)).toContain('Download Site photo.jpg');
  expect(render(true)).toContain('Uploaded');
  expect(render(true)).toContain('Preview');
  expect(render(true)).not.toMatch(/Replace file|Remove file|Select file/);
  expect(render(false)).toContain('Replace file');
  expect(render(false)).not.toMatch(/Save evidence|Replace saved file/);
  evidence.files[0]!.mediaType = 'application/pdf';
  expect(render(false)).not.toContain('Preview');
  expect(render(true)).not.toMatch(/Remove saved file|type="file"/);
  expect(render(false)).toContain('Remove saved file');
});
it('marks a new template as a draft and disables publication', () => {
  const html = renderToStaticMarkup(createElement(TemplateEditor, { initial: null }));
  expect(html).toContain('>Draft<');
  expect(html).toMatch(
    /for="template-name">Template name<span[^>]*text-red-700[^>]*> \*<\/span><\/label>/,
  );
  expect(html).toMatch(/<input[^>]*id="template-name"[^>]*required=""/);
  expect(html).toContain('for="template-description">Description</label>');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Publish<\/button>/);
  expect(html).toContain('Add field');
  expect(html).toContain('Preview form');
  expect(html).not.toContain('Delete draft');
});
it('renders ordered editable fields, escapes text and distinguishes discard from deletion', () => {
  const html = renderToStaticMarkup(createElement(TemplateEditor, { initial: row }));
  expect(html).toContain('Site &lt;inspection&gt;');
  expect(html.indexOf('value="ID"')).toBeGreaterThan(0);
  expect(html.indexOf('value="Photo"')).toBeGreaterThan(html.indexOf('value="ID"'));
  expect(html).toContain('File settings');
  expect(html).toContain('Delete draft');
  const changes = renderToStaticMarkup(
    createElement(TemplateEditor, { initial: { ...row, published } }),
  );
  expect(changes).toContain('Discard draft');
  expect(changes).not.toContain('Delete draft');
});
it('hides editing controls for inactive templates', () => {
  const html = renderToStaticMarkup(
    createElement(TemplateEditor, { initial: { ...row, isActive: false, published } }),
  );
  expect(html).toContain('Inactive');
  expect(html).toContain('for="template-name">Template name</label>');
  expect(html).not.toContain('Before publishing, add at least one field');
  for (const label of ['Add field', 'Save draft', 'Delete field', 'Discard draft', '>Publish<'])
    expect(html).not.toContain(label);
});
it('distinguishes a pending rename from the active published name', () => {
  const html = renderToStaticMarkup(
    createElement(TemplateTable, {
      zone: 'Asia/Jakarta',
      initial: {
        total: 1,
        rows: [{ ...row, updatedAt: new Date(), draftName: 'Renamed', versions: [published] }],
      },
    }),
  );
  expect(html).toContain('Renamed');
  expect(html).toContain('Site &lt;inspection&gt;');
  expect(html).toContain('Published v1');
  expect(html).toContain('Rows per page');
  expect(html).toContain('type="search"');
  expect(html).toContain('aria-label="Search templates"');
  expect(html).toContain('aria-label="Sort templates by"');
  expect(html.match(/aria-sort="descending"/g)).toHaveLength(1);
  expect(html.match(/aria-sort="none"/g)).toHaveLength(2);
  expect(html).not.toContain('>Search</button>');
  expect(html).toContain('Actions for Site &lt;inspection&gt;');
});

it('renders all six controls in definition order without submission or upload actions', () => {
  const options = [newOption('Good'), newOption('Needs service')];
  const { definition } = publishSchema.parse({
    name: 'Inspection',
    definition: {
      schemaVersion: 1,
      fields: (['input', 'radio', 'select', 'checkbox', 'textarea', 'file'] as const).map(
        (type, i) => ({
          ...newField(type),
          label: 'Question ' + i,
          required: i === 0,
          ...(type === 'radio' || type === 'select' ? { options } : {}),
          ...(type === 'file' ? { allowedTypes: ['png', 'pdf'] } : {}),
        }),
      ),
    },
  });
  const original = structuredClone(definition);
  const html = renderToStaticMarkup(createElement(TemplateForm, { definition }));
  expect(html.match(/Question \d/g)).toEqual(definition.fields.map((field) => field.label));
  for (const attribute of [
    'type="text"',
    'role="radio"',
    'role="combobox"',
    'role="checkbox"',
    '<textarea',
    'type="file"',
    'required=""',
    'Good',
    'Needs service',
    'image/png,.png,application/pdf,.pdf',
    'Maximum 5 MB',
  ])
    expect(html).toContain(attribute);
  expect(html).not.toMatch(/<form|type="submit"|image\/jpeg/);
  expect(definition).toEqual(original);
});

it('includes HEIC in the single file picker only when explicitly allowed', () => {
  const field = newField('file');
  if (field.type !== 'file') throw new Error('Expected file field');
  const render = (file: typeof field) =>
    renderToStaticMarkup(
      createElement(TemplateForm, { definition: { schemaVersion: 1, fields: [file] } }),
    );
  expect(render(field)).not.toContain('image/heic');
  const html = render({ ...field, allowedTypes: ['heic'], allowCameraCapture: true });
  expect(html).toContain('accept="image/heic,.heic"');
  expect(html).toContain('Select file');
  expect(html).toContain('No file selected.');
  expect(html).not.toMatch(/Save evidence|Upload file|Use photo/);
  expect(html).not.toContain('multiple');
});

it('renders incomplete draft choices and escapes field labels', () => {
  const definition: TemplateDraft['definition'] = {
    schemaVersion: 1,
    fields: [newField('radio'), { ...newField(), label: '<script>bad()</script>' }],
  };
  const html = renderToStaticMarkup(createElement(TemplateForm, { definition }));
  expect(html).toContain('No options configured');
  expect(html).toContain('Untitled field 1');
  expect(html).toContain('&lt;script&gt;');
});
it('guides administrators to create a first template without showing a filter reset', () => {
  const html = renderToStaticMarkup(
    createElement(TemplateTable, { zone: 'Asia/Jakarta', initial: { total: 0, rows: [] } }),
  );
  expect(html).toContain('No templates yet.');
  expect(html).toContain('href="/templates/new"');
  expect(html).not.toContain('Clear filters');
});
