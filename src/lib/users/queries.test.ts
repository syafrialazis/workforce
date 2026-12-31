import { it, expect, vi, beforeAll, afterAll } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import { userSummary, listUsers, userDetails } from './queries';
import { defaults, fromUrl, listSchema, listUrl } from './validation';
import { formatDate, displayTimeZone } from '@/lib/date';
import { requireRole } from '@/lib/auth/authorization';
import { DatabaseSync } from 'node:sqlite';
import { checkUserDirectory } from './test-directory';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/authorization', () => ({
  requireRole: vi.fn(async () => ({ id: 'acting-admin' })),
}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
const { db, close } = testDatabase();
afterAll(close);
const common = { passwordHash: 'sensitive', sessionVersion: 42, name: 'Sam' };
beforeAll(async () => {
  const creator = await db.user.create({
    data: {
      ...common,
      id: '40000000-0000-4000-8000-000000000012',
      email: 'owner@example.org',
      name: 'Owner',
      role: 'ADMIN',
      lastLoginAt: new Date('2026-12-01T10:30Z'),
    },
  });
  await db.user.createMany({
    data: Array.from({ length: 11 }, (_, i) => ({
      ...common,
      // ID order opposes insertion order and breaks ties even on the second page.
      id: '40000000-0000-4000-8000-' + String(11 - i).padStart(12, '0'),
      name: i === 10 ? 'sam' : 'Sam',
      createdBy: creator.id,
      email: 'sam_' + i + '@example.org',
      role: i === 0 ? ('ADMIN' as const) : i === 1 ? ('REVIEWER' as const) : ('WORKER' as const),
      isActive: i > 0,
    })),
  });
});
it('keeps directory ordering and a consistent snapshot during a concurrent edit', async () => {
  const isolated = testDatabase();
  try {
    const writer = new DatabaseSync(isolated.file);
    try {
      writer.exec('PRAGMA journal_mode = WAL');
    } finally {
      writer.close();
    }
    const reader = isolated.db;
    await isolated.onPeer(() => checkUserDirectory(reader, isolated.db));
  } finally {
    await isolated.close();
  }
});
it('requires administrator access independently for each query', async () => {
  for (const run of [() => listUsers({}), () => userSummary(), () => userDetails('unknown')]) {
    vi.mocked(requireRole).mockRejectedValueOnce(new Error('Denied'));
    await expect(run()).rejects.toThrow('Denied');
    expect(requireRole).toHaveBeenLastCalledWith(['ADMIN']);
  }
});
it('reports unfiltered totals and limits result fields', async () => {
  expect(await userSummary()).toEqual({ total: 12, active: 11, inactive: 1, admins: 1 });
  const result = await listUsers({ role: 'ADMIN', status: 'inactive' });
  expect(result.total).toBe(1);
  const row = result.rows[0]!;
  expect(Object.keys(row).sort()).toEqual([
    'email',
    'id',
    'isActive',
    'lastLoginAt',
    'name',
    'role',
  ]);
  expect(row.isActive).toBe(false);
  const details = await userDetails(row.id);
  expect(details?.creator).toEqual({ name: 'Owner' });
  expect(details?.credentialStatus).toBe('Established');
  expect(details?.passwordChangedAt).toBeNull();
  expect(details).not.toHaveProperty('mustChangePassword');
  expect(details).not.toHaveProperty('sessionVersion');
  expect(details).not.toHaveProperty('passwordHash');
  expect(await userDetails(crypto.randomUUID())).toBeNull();
});
it('matches visible role, status, workload and login values before pagination', async () => {
  expect((await listUsers({ search: 'Administrator' })).total).toBe(2);
  expect(await listUsers({ search: 'Active', page: 2 })).toMatchObject({
    total: 11,
    page: 2,
    rows: [expect.anything()],
  });
  expect((await listUsers({ search: 'Inactive' })).total).toBe(1);
  expect((await listUsers({ search: 'Active work orders: 0' })).total).toBe(9);
  expect(await listUsers({ search: 'Active reviews: 0' })).toMatchObject({
    total: 1,
    rows: [{ role: 'REVIEWER' }],
  });
  expect((await listUsers({ search: 'No login recorded' })).total).toBe(11);
  expect((await listUsers({ search: 'sensitive' })).total).toBe(0);
  vi.stubEnv('APP_TIME_ZONE', 'Pacific/Kiritimati');
  try {
    for (const search of ['2 Dec 2026', '2026-12-02', '00:30', 'Dec 2026'])
      expect((await listUsers({ search })).rows).toMatchObject([{ name: 'Owner' }]);
    expect((await listUsers({ search: '2026-12-01' })).total).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
});
it('matches literal name or email fragments and excludes searches from URLs', async () => {
  expect((await listUsers({ search: ' SAM_1 ' })).total).toBe(2);
  expect((await listUsers({ search: '%' })).total).toBe(0);
  expect((await listUsers({ search: '_' })).total).toBe(11);
  expect((await listUsers({ search: 'owner' })).total).toBe(1);
  expect(listUrl({ ...defaults, search: 'sensitive', status: 'active' })).toBe(
    '/users?status=active',
  );
  expect(fromUrl({ search: 'sensitive', limit: '25' })).toEqual({ ...defaults, limit: 25 });
});
it('sorts deterministically across pages, clamps overflow and keeps null logins last', async () => {
  const a = await listUsers({});
  const b = await listUsers({ page: 999 });
  expect(a.rows).toHaveLength(10);
  expect(b.page).toBe(2);
  expect(new Set([...a.rows, ...b.rows].map((row) => row.id)).size).toBe(12);
  for (const order of ['asc', 'desc']) {
    const row = (await listUsers({ sort: 'lastLoginAt', order })).rows[0]!;
    expect(row.lastLoginAt).toBeInstanceOf(Date);
    expect(row.name).toBe('Owner');
  }
  expect((await listUsers({ sort: 'email', order: 'desc' })).rows[0]?.email).toBe(
    'sam_9@example.org',
  );
});
it('keeps role and status filters, counts and public fields consistent for every sort', async () => {
  for (const sort of ['name', 'email', 'role', 'isActive', 'lastLoginAt']) {
    for (const search of ['', 'Administrator']) {
      const result = await listUsers({ sort, search, role: 'ADMIN', status: 'inactive', page: 99 });
      expect(result).toMatchObject({ total: 1, page: 1, pages: 1 });
      expect(result.rows).toEqual([
        {
          id: '40000000-0000-4000-8000-000000000011',
          name: 'Sam',
          email: 'sam_0@example.org',
          role: 'ADMIN',
          isActive: false,
          lastLoginAt: null,
        },
      ]);
    }
    expect(await listUsers({ sort, role: 'WORKER', status: 'inactive', page: 2 })).toMatchObject({
      total: 0,
      page: 1,
      pages: 1,
      rows: [],
    });
  }
});

it('orders ties by ascending ID across pages with and without search', async () => {
  const workers = [10, 9, 8, 7, 6, 5, 4, 3, 2].map((i) => 'sam_' + i);
  const sams = [...workers, 'sam_1', 'sam_0'];
  for (const [sort, order, expected] of [
    ['name', 'asc', ['owner', ...sams]],
    ['name', 'desc', [...sams, 'owner']],
    ['role', 'asc', ['sam_0', 'owner', 'sam_1', ...workers]],
    ['role', 'desc', [...workers, 'sam_1', 'sam_0', 'owner']],
    ['isActive', 'asc', ['sam_0', ...workers, 'sam_1', 'owner']],
    ['isActive', 'desc', [...workers, 'sam_1', 'owner', 'sam_0']],
    ['lastLoginAt', 'asc', ['owner', ...sams]],
    ['lastLoginAt', 'desc', ['owner', ...sams]],
    ['email', 'asc', ['owner', 'sam_0', 'sam_10', 'sam_1', ...workers.slice(1).reverse()]],
  ] as const) {
    for (const search of ['', '@example.org']) {
      const first = await listUsers({ sort, order, search });
      const last = await listUsers({ sort, order, search, page: 99 });
      expect(first.rows).toHaveLength(10);
      expect(last).toMatchObject({ total: 12, pages: 2, page: 2 });
      expect([...first.rows, ...last.rows].map((row) => row.email.split('@')[0])).toEqual(expected);
    }
  }
});

it('rejects unsupported query fields and validates timezone settings', () => {
  for (const value of [
    { role: 'root' },
    { limit: 99 },
    { page: 0 },
    { order: 'down' },
    { sort: 'passwordHash' },
    { search: 'x'.repeat(255) },
  ])
    expect(listSchema.safeParse(value).success).toBe(false);
  const date = new Date('2026-12-01T10:30Z');
  expect(formatDate(date, displayTimeZone())).toContain('17:30');
  expect(formatDate(date, displayTimeZone('UTC'))).toContain('10:30');
  expect(() => displayTimeZone('invalid')).toThrow();
});
