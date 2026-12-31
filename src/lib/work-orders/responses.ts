import 'server-only';
import { z } from 'zod';
import type { WorkOrderEvidence } from '@/generated/prisma/client';
import { fileAccept } from '@/lib/templates/file-validation';
import type { Field, TemplateDraft } from '@/lib/templates/validation';

type Evidence = Pick<WorkOrderEvidence, 'fieldId' | 'sizeBytes' | 'mediaType'>;

const responseObject = z.custom<Record<string, unknown>>((value) => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.values(value).every((answer) => answer !== undefined)
  );
}, 'Provide responses as a JSON object.');

function answerSchema(field: Exclude<Field, { type: 'file' }>, required: boolean) {
  if (field.type === 'checkbox') {
    return required
      ? z.literal(true, 'Select this checkbox to continue.')
      : z.boolean('Choose a valid checkbox value.');
  }
  if (field.type === 'select' || field.type === 'radio') {
    return z
      .string('Select an available option.')
      .refine(
        (value) => field.options.some((option) => option.id === value),
        'Select an available option.',
      );
  }
  const multiline = field.type === 'textarea';
  const limit = multiline ? 5000 : 500;
  return z
    .string('Enter a text response.')
    .max(limit, 'Enter no more than ' + limit + ' characters.')
    .refine(
      (value) => !/\p{Cc}/u.test(multiline ? value.replace(/[\r\n\t]/g, '') : value),
      'Remove unsupported control characters.',
    )
    .refine((value) => !required || value.trim().length > 0, 'Enter a response.');
}

// Definition and evidence must come from the authorized order, never the request.
export function validateResponses(
  definition: TemplateDraft['definition'],
  input: unknown,
  evidence: readonly Evidence[],
  mode: 'draft' | 'submission',
) {
  const shape: Record<string, z.ZodType<string | boolean | undefined>> = {};
  const files = new Map<string, Extract<Field, { type: 'file' }>>();
  for (const field of definition.fields) {
    if (field.type === 'file') {
      files.set(field.id, field);
      continue;
    }
    const required = mode === 'submission' && field.required;
    const schema = answerSchema(field, required);
    shape[field.id] = required ? schema : schema.optional();
  }
  return responseObject
    .pipe(z.strictObject(shape))
    .superRefine((answers, ctx) => {
      if (Buffer.byteLength(JSON.stringify(answers)) > 512 * 1024) {
        ctx.addIssue({ code: 'custom', message: 'Responses exceed the 512 KiB limit.' });
      }
      const seen = new Set<string>();
      for (const item of evidence) {
        const field = files.get(item.fieldId);
        if (
          !field ||
          seen.has(item.fieldId) ||
          !Number.isInteger(item.sizeBytes) ||
          item.sizeBytes < 1 ||
          item.sizeBytes > field.maxSizeBytes ||
          !field.allowedTypes.some((type) => fileAccept[type].split(',')[0] === item.mediaType)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [item.fieldId],
            message: 'The saved file does not meet the evidence requirements.',
          });
        }
        seen.add(item.fieldId);
      }
      if (mode === 'submission') {
        for (const field of files.values()) {
          if (field.required && !seen.has(field.id)) {
            ctx.addIssue({
              code: 'custom',
              path: [field.id],
              message: 'Provide the required evidence.',
            });
          }
        }
      }
    })
    .safeParse(input);
}
