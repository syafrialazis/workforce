import { z } from 'zod';

export const defaultFileSize = 5 * 1024 * 1024;
export const defaultFileTypes = ['jpeg', 'png', 'pdf'] as const;
export const fileTypes = [...defaultFileTypes, 'heic'] as const;

export function allowsPhotos(types: readonly (typeof fileTypes)[number][]) {
  return types.some((type) => type === 'jpeg' || type === 'png' || type === 'heic');
}

export function templateNameKey(name: string) {
  return name.trim().normalize('NFC').toLowerCase();
}

const id = z.uuid().toLowerCase();
const label = z
  .string()
  .trim()
  .max(120)
  .refine((value) => !/\p{Cc}/u.test(value), 'Control characters are not allowed');
const base = { id, label, required: z.boolean() };
const options = z.array(z.strictObject({ id, label })).max(50);
const field = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('input') }),
  z.strictObject({ ...base, type: z.literal('textarea') }),
  z.strictObject({ ...base, type: z.literal('checkbox') }),
  z.strictObject({ ...base, type: z.literal('radio'), options }),
  z.strictObject({ ...base, type: z.literal('select'), options }),
  z
    .strictObject({
      ...base,
      type: z.literal('file'),
      allowCameraCapture: z.boolean().optional(),
      allowedTypes: z
        .array(z.enum(fileTypes))
        .min(1)
        .max(fileTypes.length)
        .refine((types) => new Set(types).size === types.length, 'Duplicate file type'),
      maxSizeBytes: z
        .int()
        .positive()
        .max(10 * 1024 * 1024),
    })
    .refine((field) => !field.allowCameraCapture || allowsPhotos(field.allowedTypes), {
      path: ['allowCameraCapture'],
      message: 'Select at least one image format to enable camera capture.',
    }),
]);
export type Field = z.infer<typeof field>;

const definition = z
  .strictObject({
    schemaVersion: z.literal(1),
    fields: z.array(field).max(100),
  })
  .superRefine((value, ctx) => {
    const ids = new Set<string>();
    value.fields.forEach((item, index) => {
      const path = ['fields', index];
      if (ids.has(item.id))
        ctx.addIssue({ code: 'custom', path: [...path, 'id'], message: 'Duplicate field ID' });
      ids.add(item.id);
      if (!('options' in item)) return;
      const optionIds = new Set<string>();
      const labels = new Set<string>();
      item.options.forEach((option, i) => {
        const optionPath = [...path, 'options', i];
        const key = templateNameKey(option.label);
        if (optionIds.has(option.id))
          ctx.addIssue({
            code: 'custom',
            path: [...optionPath, 'id'],
            message: 'Duplicate option ID',
          });
        if (key && labels.has(key))
          ctx.addIssue({
            code: 'custom',
            path: [...optionPath, 'label'],
            message: 'Duplicate option label',
          });
        optionIds.add(option.id);
        labels.add(key);
      });
    });
    if (new TextEncoder().encode(JSON.stringify(value)).length > 256 * 1024)
      ctx.addIssue({ code: 'custom', message: 'Definition exceeds 256 KiB' });
  });

export const draftSchema = z.strictObject({
  name: label.refine((value) => value.length > 0, 'Missing template name'),
  description: z.string().trim().max(1000).optional(),
  definition,
});
export type TemplateDraft = z.infer<typeof draftSchema>;

export const publishSchema = draftSchema.superRefine(({ definition }, ctx) => {
  const fields = ['definition', 'fields'];
  if (!definition.fields.length)
    ctx.addIssue({ code: 'custom', path: fields, message: 'Add at least one field' });
  definition.fields.forEach((item, index) => {
    const path = [...fields, index];
    if (!item.label)
      ctx.addIssue({ code: 'custom', path: [...path, 'label'], message: 'Missing field label' });
    if (!('options' in item)) return;
    if (item.options.length < 2)
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'options'],
        message: 'Add at least two options',
      });
    item.options.forEach((option, i) => {
      if (!option.label)
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'options', i, 'label'],
          message: 'Missing option label',
        });
    });
  });
});
