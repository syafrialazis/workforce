import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import { hashPassword } from '@/lib/auth/password';
import { getCurrentUser } from '@/lib/auth/authorization';
import { sendInvitation } from '@/lib/email/smtp';
import { POST } from '@/app/api/users/import/commit/route';
import { storedArchive, unpack } from './archive';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/authorization', () => ({
  getCurrentUser: vi.fn(async () => ({ role: 'ADMIN' })),
  requireAdministrator: async () => actor,
}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
vi.mock('@/lib/email/smtp', () => ({
  emailConfig: () => ({ status: enabled ? 'ready' : 'disabled', settings: {} }),
  sendInvitation: vi.fn(async () => 'accepted'),
}));
const { db, close } = testDatabase();
const actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
const password = randomBytes(20).toString('hex');
const origin = 'https://example.org';
let enabled = true;
beforeAll(async () => {
  vi.stubEnv('NEXTAUTH_URL', origin);
  vi.stubEnv('NEXTAUTH_SECRET', '1'.repeat(64));
  vi.stubEnv('LOGIN_THROTTLE_SECRET', '2'.repeat(64));
  vi.stubEnv('USER_EMAIL_DOMAIN', '@example.org');
  await db.user.create({
    data: {
      id: actor.id,
      email: 'owner@example.org',
      name: 'Owner',
      role: 'ADMIN',
      passwordHash: await hashPassword(password),
    },
  });
});
beforeEach(async () => {
  vi.clearAllMocks();
  enabled = true;
  actor.deadline = Date.now() + 600000;
  actor.version = (await db.user.findUniqueOrThrow({ where: { id: actor.id } })).sessionVersion;
  await db.loginThrottle.deleteMany();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await close();
});

async function workbook(entries: string[]) {
  const parts = await unpack(readFileSync('src/lib/users/import/workforce-user-import.xlsx'));
  const path = 'xl/worksheets/sheet1.xml';
  const rows = entries
    .map((entry, i) => {
      const [email, role] = entry.split(' ');
      const n = i + 2;
      return (
        '<row r="' +
        n +
        '">' +
        ['Ada', email + '@example.org', role]
          .map(
            (value, j) =>
              '<c r="' + 'ABC'[j] + n + '" t="inlineStr"><is><t>' + value + '</t></is></c>',
          )
          .join('') +
        '</row>'
      );
    })
    .join('');
  parts.set(
    path,
    Buffer.from(
      parts
        .get(path)!
        .toString()
        .replace('</sheetData>', rows + '</sheetData>'),
    ),
  );
  return storedArchive(parts);
}
function submit(file: Buffer, changes: Record<string, unknown> = {}, source = origin) {
  const body = new FormData();
  body.append('file', new Blob([new Uint8Array(file)]), 'users.xlsx');
  body.append(
    'confirmation',
    JSON.stringify({
      password,
      digest: createHash('sha256').update(file).digest('hex'),
      selected: [2, 3, 4, 5, 6, 7],
      ...changes,
    }),
  );
  return POST(
    new Request(origin + '/api/users/import/commit', {
      method: 'POST',
      headers: { origin: source },
      body,
    }),
  );
}

it('rechecks access, confirmation, SMTP readiness, password and the per-admin import limit', async () => {
  const file = await workbook(['blocked WORKER']);
  expect((await submit(file, {}, 'https://other.org')).status).toBe(403);
  vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
  expect((await submit(file)).status).toBe(401);
  vi.mocked(getCurrentUser).mockResolvedValueOnce({
    role: 'REVIEWER',
    email: 'r@example.org',
    id: 'r',
    name: 'R',
  });
  expect((await submit(file)).status).toBe(403);
  expect((await submit(file, { digest: '0'.repeat(64) })).status).toBe(409);
  expect((await submit(file, { selected: [] })).status).toBe(400);
  enabled = false;
  expect((await submit(file)).status).toBe(503);
  enabled = true;
  for (let i = 0; i < 5; i++)
    expect((await submit(file, { password: 'incorrect' })).status).toBe(403);
  expect((await submit(file)).status).toBe(429);
  expect(await db.user.count({ where: { email: 'blocked@example.org' } })).toBe(0);
  expect(sendInvitation).not.toHaveBeenCalled();
});

it('commits eligible rows independently, preserves duplicates and reports SMTP failure separately', async () => {
  const file = await workbook([
    'ada invalid',
    'ADA admin',
    'ada REVIEWER',
    'owner WORKER',
    'may REVIEWER',
    'sam WORKER',
  ]);
  vi.mocked(sendInvitation).mockResolvedValueOnce('rejected');
  const response = await submit(file);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const { rows } = await response.json();
  expect(rows.map((r: { issues: string[] }) => r.issues.length)).toEqual([1, 0, 1, 1, 0, 0]);
  expect(rows[1].warning).toContain('Reissue');
  expect(rows[4].warning).toBe('');
  expect(sendInvitation).toHaveBeenCalledTimes(3);
  const links = vi.mocked(sendInvitation).mock.calls.map((call) => call[2]);
  expect(new Set(links).size).toBe(3);
  for (const link of links) {
    expect(link).toContain(origin + '/change-password?setup=1#');
    expect(JSON.stringify(rows)).not.toContain(link.split('#')[1]);
  }
  const users = await db.user.findMany({
    where: { createdBy: actor.id },
    orderBy: { email: 'asc' },
  });
  expect(users.map((u) => u.role)).toEqual(['ADMIN', 'REVIEWER', 'WORKER']);
  expect(users[0]).toMatchObject({
    mustChangePassword: true,
    temporaryPasswordExpiresAt: null,
    updatedBy: actor.id,
    activationTokenHash: createHash('sha256')
      .update(new URL(links[0]!).hash.slice(1))
      .digest('hex'),
  });
  expect(users[0]!.activationExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 23 * 3600000);
  const retry = await submit(file);
  expect((await retry.json()).rows.every((r: { issues: string[] }) => r.issues.length)).toBe(true);
  expect(sendInvitation).toHaveBeenCalledTimes(3);
  expect(
    await db.user.findMany({ where: { createdBy: actor.id }, orderBy: { email: 'asc' } }),
  ).toEqual(users);
});

it('isolates a concurrent duplicate, skips unconfirmed rows and continues with later accounts', async () => {
  const file = await workbook(['first WORKER', 'race WORKER', 'skip ADMIN', 'last WORKER']);
  vi.mocked(sendInvitation).mockImplementationOnce(async () => {
    await db.user.create({
      data: { name: 'Other', email: 'race@example.org', role: 'REVIEWER', passwordHash: 'private' },
    });
    return 'accepted';
  });
  const { rows } = await (await submit(file, { selected: [2, 3, 5] })).json();
  expect(rows[1].issues[0]).toContain('already exists');
  expect(rows[2].issues[0]).toContain('Not included');
  expect(rows[3].issues).toEqual([]);
  expect(sendInvitation).toHaveBeenCalledTimes(2);
});
it('checks the original session deadline between commits', async () => {
  const file = await workbook(['early REVIEWER', 'late ADMIN']);
  vi.mocked(sendInvitation).mockImplementationOnce(async () => {
    actor.deadline = Date.now();
    return 'accepted';
  });
  const { rows } = await (await submit(file)).json();
  expect(rows[0].issues).toEqual([]);
  expect(rows[1].issues[0]).toContain('stopped');
  expect(sendInvitation).toHaveBeenCalledTimes(1);
});
it('stops when the administrator is revoked between commits', async () => {
  const file = await workbook(['one WORKER', 'two ADMIN', 'three REVIEWER']);
  vi.mocked(sendInvitation).mockImplementationOnce(async () => {
    await db.user.update({ where: { id: actor.id }, data: { sessionVersion: { increment: 1 } } });
    return 'accepted';
  });
  const { rows } = await (await submit(file)).json();
  expect(rows[0].issues).toEqual([]);
  expect(rows[1].issues[0]).toContain('access changed');
  expect(rows[2].issues[0]).toContain('stopped');
  expect(sendInvitation).toHaveBeenCalledTimes(1);
});
