import { z } from 'zod';
import { email } from '../auth/validation.ts';
import type { Role } from '@/generated/prisma/client';

export const roleLabels: Record<Role, string> = {
  WORKER: 'Worker',
  REVIEWER: 'Reviewer',
  ADMIN: 'Administrator',
};

export const workloadLabels = {
  WORKER: 'Active work orders',
  REVIEWER: 'Active reviews',
};

export function emailDomain(value = '') {
  const domain = value.trim().toLowerCase();
  if (domain && (!domain.startsWith('@') || !email.safeParse('a' + domain).success)) {
    throw new Error('USER_EMAIL_DOMAIN must be empty or an exact domain such as @example.org');
  }
  return domain;
}

export function newAccount(domain: string) {
  return z.strictObject({
    name: z
      .string()
      .trim()
      .min(1, 'Missing name')
      .max(120, 'Name should not be longer than 120 characters.')
      .refine((value) => !/[\p{Cc}]/u.test(value), 'Control characters are not allowed'),
    email: email.refine(
      (value) => !domain || value.endsWith(domain),
      'Email address should be ending in ' + domain + '.',
    ),
    role: z.enum(['WORKER', 'REVIEWER', 'ADMIN']),
  });
}
export type AccountInput = z.infer<ReturnType<typeof newAccount>>;
export const columns = {
  name: 'Name',
  email: 'Email Address',
  role: 'Role',
  isActive: 'Status and Advisories',
  lastLoginAt: 'Last Login',
};
export const listSchema = z.object({
  search: z.string().max(254).trim().default(''),
  role: z.enum(['all', 'WORKER', 'REVIEWER', 'ADMIN']).default('all'),
  status: z.enum(['all', 'active', 'inactive']).default('all'),
  sort: z.enum(['name', 'email', 'role', 'isActive', 'lastLoginAt']).default('name'),
  order: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce
    .number()
    .int()
    .refine((value) => [10, 25, 50].includes(value))
    .default(10),
});
export type Filters = z.infer<typeof listSchema>;
export const defaults = listSchema.parse({});
export function fromUrl({
  role,
  status,
  sort,
  order,
  page,
  limit,
}: Record<string, string | string[] | undefined>) {
  const parsed = listSchema.safeParse({ role, status, sort, order, page, limit });
  return parsed.success ? parsed.data : defaults;
}
export function listUrl(filters: Filters) {
  const params = new URLSearchParams();
  for (const key of ['role', 'status', 'sort', 'order', 'page', 'limit'] as const) {
    if (filters[key] !== defaults[key]) params.set(key, String(filters[key]));
  }
  return params.size ? '/users?' + params.toString() : '/users';
}
