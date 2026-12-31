import { expect, it } from 'vitest';
import { newField, newOption } from '@/lib/templates/fields';
import { draftSchema, publishSchema, templateNameKey } from '@/lib/templates/validation';

const input = { ...newField(), label: 'Equipment ID' };
const choice = { ...input, type: 'radio', options: [newOption('Good'), newOption('Unsafe')] };
const file = { ...newField('file'), label: 'Photo' };

it.each([draftSchema, publishSchema])(
  'checks camera eligibility for draft and published definitions',
  (schema) => {
    for (const allowedTypes of [
      ['jpeg'],
      ['png'],
      ['heic'],
      ['jpeg', 'pdf'],
      ['jpeg', 'png', 'pdf', 'heic'],
    ]) {
      expect(
        schema.safeParse(template({ ...file, allowedTypes, allowCameraCapture: true })).success,
      ).toBe(true);
    }
    const pdf = { ...file, allowedTypes: ['pdf'] };
    expect(schema.safeParse(template(pdf)).success).toBe(true);
    expect(schema.safeParse(template({ ...pdf, allowCameraCapture: false })).success).toBe(true);
    for (const invalid of [
      { ...pdf, allowCameraCapture: true },
      { ...file, allowCameraCapture: 'true' },
      { ...input, allowCameraCapture: false },
      { ...file, allowedTypes: ['heif'] },
    ]) {
      expect(schema.safeParse(template(invalid)).success).toBe(false);
    }
  },
);
function template(...fields: unknown[]) {
  return { name: ' Inspection ', definition: { schemaVersion: 1, fields } };
}

it('publishes all six supported field types in order', () => {
  const fields = [
    input,
    choice,
    { ...newField('select'), options: choice.options },
    newField('checkbox'),
    newField('textarea'),
    file,
  ].map((item, i) => ({ ...item, id: crypto.randomUUID(), label: 'Question ' + i }));
  const parsed = publishSchema.parse(template(...fields));
  expect(parsed.name).toBe('Inspection');
  expect(parsed.definition.fields).toEqual(fields);
});

it('uses trimmed, case-insensitive, canonically equivalent name keys', () => {
  expect(templateNameKey(' CAFÉ ')).toBe(templateNameKey('cafe\u0301'));
});

it.each(['', '   ', 'a'.repeat(121), 'Bad\u0000name'])('rejects invalid name %j', (name) => {
  expect(draftSchema.safeParse({ ...template(), name }).success).toBe(false);
});

it('allows incomplete drafts but requires complete fields and choices for publication', () => {
  for (const value of [
    template(),
    template({ ...input, label: ' ', required: true }),
    template(newField('select')),
    template({ ...choice, options: [newOption('One')] }),
    template({ ...choice, options: [newOption(), newOption()] }),
  ]) {
    expect(draftSchema.safeParse(value).success).toBe(true);
    expect(publishSchema.safeParse(value).success).toBe(false);
  }
});

it('rejects malformed or unsupported definitions even in drafts', () => {
  for (const value of [
    null,
    template(null),
    template({ ...input, id: 'invalid' }),
    template({ ...input, type: 'number' }),
    template({ ...input, required: 'yes' }),
    template({ ...input, order: 1 }),
    template({ ...input, options: [] }),
    template({ ...input, label: 'a'.repeat(121) }),
    template({ ...input, inputType: 'number' }),
    { ...template(), definition: { schemaVersion: 2, fields: [] } },
    { ...template(), description: 'x'.repeat(1001) },
    { ...template(), publishedBy: 'admin' },
    template({ ...choice, options: null }),
  ]) {
    expect(draftSchema.safeParse(value).success).toBe(false);
  }
});

it('detects duplicate UUIDs and reports the offending field', () => {
  const result = draftSchema.safeParse(template(input, { ...input, id: input.id.toUpperCase() }));
  expect(result.error?.issues[0]?.path).toEqual(['definition', 'fields', 1, 'id']);
});

it.each(['select', 'radio'])('validates %s options', (type) => {
  const first = newOption('Good');
  for (const options of [
    [first, { ...first, label: 'Other' }],
    [first, newOption(' good ')],
    Array.from({ length: 51 }, (_, i) => newOption(String(i))),
  ]) {
    expect(draftSchema.safeParse(template({ ...choice, type, options })).success).toBe(false);
  }
});

it('enforces file allowlists and integer byte limits', () => {
  for (const allowedTypes of [[], ['jpeg', 'jpeg'], ['image/*'], ['exe']])
    expect(draftSchema.safeParse(template({ ...file, allowedTypes })).success).toBe(false);
  for (const maxSizeBytes of [0, -1, 1.2, 10485761])
    expect(draftSchema.safeParse(template({ ...file, maxSizeBytes })).success).toBe(false);
  for (const maxSizeBytes of [1, 10485760])
    expect(publishSchema.safeParse(template({ ...file, maxSizeBytes })).success).toBe(true);
});

it('bounds field count and serialized UTF-8 size independently', () => {
  const fields = Array.from({ length: 100 }, () => ({ ...newField(), label: 'A' }));
  expect(publishSchema.safeParse(template(...fields)).success).toBe(true);
  expect(draftSchema.safeParse(template(...fields, input)).success).toBe(false);
  const options = Array.from({ length: 50 }, (_, i) => newOption('界'.repeat(110) + i));
  const large = template(
    ...fields.slice(0, 16).map((item) => ({ ...item, type: 'select', options })),
  );
  expect(JSON.stringify(large).length).toBeLessThan(256 * 1024);
  expect(draftSchema.safeParse(large).error?.issues[0]?.message).toContain('256 KiB');
});
