import { expect, it } from 'vitest';
import {
  changeFieldType,
  discardDraft,
  moveItem,
  newField,
  newOption,
  removeItem,
} from '@/lib/templates/fields';
import { publishSchema } from '@/lib/templates/validation';

it('keeps camera capture and HEIC opt-in for new file fields', () => {
  const field = newField('file');
  if (field.type !== 'file') throw new Error('Expected file field');
  expect(field.allowedTypes).toEqual(['jpeg', 'png', 'pdf']);
  expect(field.allowCameraCapture).toBeUndefined();
});

it('preserves identities through edits, moves and removal', () => {
  const a = newField();
  const b = newField();
  const edited = { ...a, label: 'Equipment', required: true };
  const fields = [edited, b];
  expect(moveItem(fields, a.id, -1)).toEqual(fields);
  expect(moveItem(fields, b.id, 1)).toEqual(fields);
  expect(moveItem(fields, 'missing', 1)).toEqual(fields);
  const moved = moveItem(fields, b.id, -1);
  expect(moved.map((item) => item.id)).toEqual([b.id, a.id]);
  expect(removeItem(moved, b.id)).toEqual([edited]);
  expect(fields).toEqual([edited, b]);
  expect(newField().id).not.toBe(b.id);
});

it('replaces incompatible configuration only on a type change', () => {
  const field = { ...newField('file'), label: 'Proof', required: true };
  expect(changeFieldType(field, 'file')).toBe(field);
  const changed = changeFieldType(field, 'select');
  expect(changed.id).not.toBe(field.id);
  expect(changed).toEqual({
    id: changed.id,
    label: 'Proof',
    required: true,
    type: 'select',
    options: [],
  });
});

it('discards changes and isolates nested options from published content', () => {
  const a = newOption('Yes');
  const b = newOption('No');
  const published = publishSchema.parse({
    name: 'Safety',
    definition: {
      schemaVersion: 1,
      fields: [{ ...newField('radio'), label: 'Safe?', options: [a, b] }],
    },
  });
  const original = structuredClone(published);
  const draft = discardDraft(published);
  const field = draft?.definition.fields[0];
  if (field?.type !== 'radio') throw new Error('Missing radio field');
  field.label = 'Changed';
  field.options[0]!.label = 'New';
  expect(moveItem(field.options, a.id, 1).map((item) => item.id)).toEqual([b.id, a.id]);
  field.options = removeItem(field.options, b.id);
  expect(published).toEqual(original);
  expect(discardDraft(published)).toEqual(original);
  expect(discardDraft(null)).toBeNull();
});
