import { monthSchema, listSchema } from './validation';
import type { z } from 'zod';
type Filters = z.infer<typeof listSchema>;
export function adminFilters(params: Record<string, string | string[] | undefined>) {
  const { status, priority, sort, direction, page, limit } = params;
  const parsed = listSchema.safeParse({
    status,
    priority,
    sort,
    order: direction,
    page: typeof page === 'string' ? Number(page) : page,
    limit: typeof limit === 'string' ? Number(limit) : limit,
  });
  if (!parsed.success) return listSchema.parse({});
  const result = parsed.data;
  if (result.status === 'COMPLETED')
    result.completedMonth = monthSchema.safeParse(params.completedMonth).data;
  if (result.sort === 'availableSince' && result.status !== 'UNCLAIMED')
    return { ...result, sort: 'createdAt' as const, order: 'desc' as const };
  return result;
}
export function adminUrl(filters: Partial<Filters>) {
  const defaults = listSchema.parse({});
  const params = new URLSearchParams();
  for (const key of [
    'status',
    'completedMonth',
    'priority',
    'sort',
    'order',
    'page',
    'limit',
  ] as const) {
    const value = filters[key];
    if (value !== undefined && value !== defaults[key])
      params.set(key === 'order' ? 'direction' : key, String(value));
  }
  return '/work-orders' + (params.size ? '?' + params : '');
}
