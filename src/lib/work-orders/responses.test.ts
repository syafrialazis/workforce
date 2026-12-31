import { expect, it, vi } from 'vitest';
import type { TemplateDraft } from '@/lib/templates/validation';
import { validateResponses } from './responses';

vi.mock('server-only', () => ({}));
const input = crypto.randomUUID(),
  textarea = crypto.randomUUID(),
  checkbox = crypto.randomUUID();
const radio = crypto.randomUUID(),
  select = crypto.randomUUID(),
  file = crypto.randomUUID();
const options = [
  { id: crypto.randomUUID(), label: 'Pass' },
  { id: crypto.randomUUID(), label: 'Fail' },
];
const required = { label: 'Test', required: true };
const definition: TemplateDraft['definition'] = {
  schemaVersion: 1,
  fields: [
    { ...required, type: 'input', id: input },
    { ...required, type: 'textarea', id: textarea },
    { ...required, type: 'checkbox', id: checkbox },
    { ...required, type: 'radio', id: radio, options },
    { ...required, type: 'select', id: select, options },
    { ...required, type: 'file', id: file, allowedTypes: ['png'], maxSizeBytes: 100 },
  ],
};
const answers = {
  [input]: 'Pump',
  [textarea]: 'One\nTwo\tThree',
  [checkbox]: true,
  [radio]: options[0]!.id,
  [select]: options[1]!.id,
};
const photo = { fieldId: file, sizeBytes: 100, mediaType: 'image/png' };
it('allows incomplete drafts and preserves supplied values', () => {
  const partial = { [checkbox]: false, [input]: ' ' };
  expect(validateResponses(definition, partial, [], 'draft')).toEqual({
    success: true,
    data: partial,
  });
  expect(validateResponses(definition, answers, [photo], 'submission')).toEqual({
    success: true,
    data: answers,
  });
  const optional = {
    ...definition,
    fields: definition.fields.map((field) => ({ ...field, required: false })),
  };
  expect(validateResponses(optional, partial, [], 'submission').success).toBe(true);
  for (const field of definition.fields) {
    const data = Object.fromEntries(Object.entries(answers).filter(([key]) => key !== field.id));
    const result = validateResponses(
      definition,
      data,
      field.id === file ? [] : [photo],
      'submission',
    );
    expect(result.error?.issues[0]?.path).toEqual([field.id]);
  }
  for (const invalid of [{ [checkbox]: false }, { [input]: '  ' }, { [textarea]: '\n' }]) {
    expect(
      validateResponses(definition, { ...answers, ...invalid }, [photo], 'submission').success,
    ).toBe(false);
  }
});
it('rejects unexpected keys, file references, malformed choices and invalid text even in drafts', () => {
  for (const data of [
    null,
    new Date(),
    new Map(),
    { [input]: undefined },
    { ['__proto__']: 'invalid' },
    [],
    true,
    { definition },
    { [file]: crypto.randomUUID() },
    { [crypto.randomUUID()]: 'unknown' },
    { [input]: {} },
    { [input]: 'line\nbreak' },
    { [textarea]: '\u0000' },
    { [checkbox]: 'true' },
    { [radio]: 'Pass' },
    { [select]: crypto.randomUUID() },
    { [radio]: [options[0]!.id] },
    { [input]: 'x'.repeat(501) },
    { [textarea]: 'x'.repeat(5001) },
  ]) {
    expect(validateResponses(definition, data, [], 'draft').success).toBe(false);
  }
  expect(
    validateResponses(
      definition,
      { [input]: 'x'.repeat(500), [textarea]: 'x'.repeat(5000) },
      [],
      'draft',
    ).success,
  ).toBe(true);
});
it('checks metadata against the specific file field and rejects duplicate evidence', () => {
  for (const evidence of [
    [photo, photo],
    [{ ...photo, sizeBytes: 0 }],
    [{ ...photo, sizeBytes: 101 }],
    [{ ...photo, mediaType: 'image/jpeg' }],
    [{ ...photo, fieldId: input }],
  ]) {
    expect(validateResponses(definition, answers, evidence, 'draft').success).toBe(false);
  }
});
it('counts serialized UTF-8 bytes across the entire response object', () => {
  const fields = Array.from({ length: 36 }, () => ({
    ...required,
    type: 'textarea' as const,
    id: crypto.randomUUID(),
  }));
  const data = Object.fromEntries(fields.map((f) => [f.id, '界'.repeat(4800)]));
  const remaining = 524288 - Buffer.byteLength(JSON.stringify(data));
  for (const f of fields) {
    const n = Math.min(200, 524288 - Buffer.byteLength(JSON.stringify(data)));
    data[f.id] += 'x'.repeat(n);
  }
  expect(remaining).toBeGreaterThan(0);
  expect(Buffer.byteLength(JSON.stringify(data))).toBe(524288);
  const form = { schemaVersion: 1 as const, fields };
  expect(validateResponses(form, data, [], 'submission').success).toBe(true);
  data[fields[35]!.id] += 'x';
  expect(validateResponses(form, data, [], 'submission').error?.issues[0]?.path).toEqual([]);
});
