import { z } from 'zod';
import { latitude, longitude } from '../geo/coordinates.ts';
import {
  WorkOrderExecutionStatus,
  WorkOrderPriority,
  WorkOrderStatus,
} from '../../generated/prisma/enums.ts';

const id = z.uuid().toLowerCase();
export const registerRowLimit = 10000;
export const workbookRowLimit = 100;
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Enter no more than ${max} characters.`)
    .refine((value) => !/\p{Cc}/u.test(value), 'Control characters are not allowed.');
const optional = (schema: z.ZodString) => schema.nullish().transform((value) => value || null);

export const workOrderContent = z
  .strictObject({
    title: text(200).min(1, 'Enter a work order title.'),
    instructions: optional(
      z
        .string()
        .trim()
        .max(5000, 'Enter no more than 5,000 characters.')
        .refine(
          (value) => !/\p{Cc}/u.test(value.replace(/[\r\n\t]/g, '')),
          'Remove unsupported control characters.',
        ),
    ),
    targetAsset: optional(text(200)),
    location: optional(text(300)),
    latitude,
    longitude,
    priority: z.enum(WorkOrderPriority, { error: 'Select a valid priority.' }),
    dueDate: z
      .union([z.literal(''), z.iso.date({ error: 'Enter a valid due date.' })])
      .nullish()
      .transform((value) => value || null),
    templateId: z.uuid({ error: 'Select a published template.' }).toLowerCase(),
    templateVersionId: z.uuid({ error: 'Select a published template version.' }).toLowerCase(),
  })
  .superRefine(({ latitude, longitude }, ctx) => {
    if (
      (latitude == null) !== (longitude == null) ||
      (latitude === undefined) !== (longitude === undefined)
    ) {
      const missing =
        latitude === undefined || (latitude === null && longitude !== undefined)
          ? 'latitude'
          : 'longitude';
      ctx.addIssue({
        code: 'custom',
        path: [missing],
        message: 'Enter both coordinates or clear both fields.',
      });
    }
  });
const existing = { id, revision: z.int().min(0).max(2147483646) };
export const publicationSelection = z.strictObject({
  orders: z
    .array(z.strictObject(existing))
    .min(1)
    .max(50)
    .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length),
});
export const executionCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...existing, action: z.enum(['enRoute', 'start']) }),
  z.strictObject({
    ...existing,
    action: z.enum(['saveDraft', 'submit', 'resubmit']),
    responses: z.unknown(),
  }),
]);
export const claimCommand = z.strictObject({
  ...existing,
  acknowledgement: z
    .strictObject({
      active: z.int().nonnegative(),
      recommended: z.int().positive(),
    })
    .optional(),
});
const assignmentReason = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((value) => !value.includes('\0'));
export const amendmentLabels = {
  title: 'Title',
  instructions: 'Instructions',
  targetAsset: 'Target asset',
  location: 'Location',
  latitude: 'Latitude',
  longitude: 'Longitude',
  priority: 'Priority',
  dueDate: 'Due date',
} as const;

const amendmentKeys = z.enum(Object.keys(amendmentLabels) as (keyof typeof amendmentLabels)[]);
const auditValue = z.union([z.string(), z.number(), z.null()]);
export const amendmentDetails = z.object({
  changes: z.array(z.object({ field: amendmentKeys, before: auditValue, after: auditValue })),
});

type Editable = Pick<z.output<typeof workOrderContent>, keyof typeof amendmentLabels>;

export function amendmentChanges(before: Editable, after: Partial<Editable>) {
  return amendmentKeys.options.flatMap((field) => {
    const value = after[field];
    return value === undefined || before[field] === value
      ? []
      : [{ field, before: before[field] ?? null, after: value }];
  });
}

const { title, instructions, targetAsset, location, priority, dueDate } = workOrderContent.shape;
export const amendmentCommand = z.strictObject({
  ...existing,
  reason: assignmentReason,
  changes: z
    .strictObject({
      title,
      instructions,
      targetAsset,
      location,
      latitude,
      longitude,
      priority,
      dueDate,
    })
    .partial(),
});

export const cancellationCommand = z.strictObject({
  ...existing,
  confirmed: z.literal(true),
  reason: assignmentReason,
  pendingIds: z.array(id).max(2),
});
const assignmentChange = {
  ...existing,
  assignmentId: id,
  expectedPendingId: id.nullable().optional(),
  reason: assignmentReason,
};
const requestFields = { assignmentId: id, creationRequestId: id, reason: assignmentReason };
export const createRequestCommand = z.discriminatedUnion('type', [
  z.strictObject({ ...requestFields, type: z.literal('RELEASE') }),
  z.strictObject({
    ...requestFields,
    type: z.literal('REASSIGNMENT'),
    nominatedUserId: id.optional(),
  }),
]);
export const withdrawRequestCommand = z.strictObject({
  requestId: id,
  reason: assignmentReason.optional(),
});
export const rejectRequestCommand = z.strictObject({ requestId: id, reason: assignmentReason });
export const approveRequestCommand = rejectRequestCommand.extend({
  revision: existing.revision,
  replacementId: id.optional(),
  acknowledgement: claimCommand.shape.acknowledgement,
});
export const assignmentCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...assignmentChange, action: z.literal('release') }),
  z.strictObject({
    ...assignmentChange,
    action: z.literal('reassign'),
    replacementId: id,
    acknowledgement: claimCommand.shape.acknowledgement,
  }),
]);
export const workOrderCommand = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.enum(['create', 'createAndPublish']),
    creationRequestId: id,
    content: workOrderContent,
  }),
  z.strictObject({ ...existing, action: z.enum(['save', 'publish']), content: workOrderContent }),
  z.strictObject({ ...existing, action: z.enum(['unpublish', 'delete']) }),
]);

export const operationalLabels = {
  ACTIVE: 'Active',
  UNCLAIMED: 'Unclaimed',
  IN_EXECUTION: 'In execution',
  REVIEW: 'Awaiting or under review',
  OVERDUE: 'Overdue',
  UPCOMING: 'Upcoming deadlines',
};
export const monthSchema = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);
export const listSchema = z.strictObject({
  completedMonth: monthSchema.optional(),
  search: text(120).default(''),
  status: z
    .enum([
      'all',
      ...Object.values(WorkOrderStatus),
      'CANCELLED',
      'UNASSIGNED',
      ...(Object.keys(operationalLabels) as (keyof typeof operationalLabels)[]),
      'ASSIGNED',
      ...Object.values(WorkOrderExecutionStatus),
    ])
    .default('all'),
  priority: z.union([z.literal('all'), z.enum(WorkOrderPriority)]).default('all'),
  sort: z
    .enum([
      'referenceNumber',
      'assignee',
      'template',
      'priority',
      'status',
      'dueDate',
      'createdAt',
      'availableSince',
    ])
    .default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.int().min(1).max(1000000).default(1),
  limit: z.literal([10, 25, 50]).default(10),
});
export const exportSchema = listSchema.omit({ page: true, limit: true });

export const exportRequestSchema = exportSchema
  .extend({ format: z.enum(['import', 'register']).default('import') })
  .refine(
    (f) =>
      f.format === 'import' ||
      ((!f.completedMonth || f.status === 'COMPLETED') &&
        (f.sort !== 'availableSince' || f.status === 'UNCLAIMED')),
  );

const workerFilters = listSchema.pick({
  search: true,
  priority: true,
  page: true,
  limit: true,
  order: true,
});
const workerSorts = ['referenceNumber', 'title', 'location', 'priority', 'dueDate'] as const;
export const availableReviewsSchema = workerFilters.extend({
  sort: z.enum([...workerSorts, 'submittedAt', 'assignee', 'template']).default('priority'),
});
export const myReviewsSchema = availableReviewsSchema.extend({
  reviewStatus: z.enum(['all', 'UNDER_REVIEW', 'RESUBMITTED', 'REVISION_REQUESTED']).default('all'),
});
export const availableWorkSchema = workerFilters.extend({
  sort: z.enum([...workerSorts, 'publishedAt']).default('publishedAt'),
  proximity: z
    .strictObject({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      radius: z.literal([0, 1, 5, 10, 25, 50, 'unknown']),
      nearest: z.boolean(),
    })
    .optional(),
});
export const myWorkSchema = workerFilters.extend({
  executionStatus: z
    .enum(['all', 'ASSIGNED', ...Object.values(WorkOrderExecutionStatus)])
    .default('all'),
  sort: z.enum([...workerSorts, 'claimedAt', 'executionStatus']).default('dueDate'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
