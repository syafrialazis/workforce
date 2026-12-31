import { z } from 'zod';
import {
  AssignmentRequestStatus,
  AssignmentRequestType,
  AssignmentRole,
} from '../../generated/prisma/enums.ts';
import { listSchema } from './validation.ts';

export const columns = {
  title: 'Work order',
  requester: 'Requester',
  type: 'Request',
  nominee: 'Nominated replacement',
  requestedAt: 'Requested on',
  status: 'Status',
};
export const requestFilters = listSchema
  .pick({ page: true, limit: true, search: true, order: true })
  .extend({
    status: z.union([z.literal('all'), z.enum(AssignmentRequestStatus)]).default('PENDING'),
    type: z.union([z.literal('all'), z.enum(AssignmentRequestType)]).default('all'),
    role: z.union([z.literal('all'), z.enum(AssignmentRole)]).default('all'),
    sort: z.enum(Object.keys(columns) as (keyof typeof columns)[]).default('requestedAt'),
  });
export type Filters = z.infer<typeof requestFilters>;
export const defaults = requestFilters.parse({});
export function fromUrl({
  role,
  type,
  status,
  sort,
  order,
  page,
  limit,
}: Record<string, string | string[] | undefined>) {
  const result = requestFilters.safeParse({
    role,
    type,
    status,
    sort,
    order,
    page: typeof page === 'string' ? Number(page) : page,
    limit: typeof limit === 'string' ? Number(limit) : limit,
  });
  return result.success ? result.data : defaults;
}
export function listUrl(filters: Filters) {
  const params = new URLSearchParams();
  for (const key of ['role', 'type', 'status', 'sort', 'order', 'page', 'limit'] as const) {
    if (filters[key] !== defaults[key]) params.set(key, String(filters[key]));
  }
  return params.size ? '/assignment-requests?' + params : '/assignment-requests';
}
