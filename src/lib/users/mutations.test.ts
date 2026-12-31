import { randomBytes } from 'node:crypto';
import { beforeAll, afterAll, it, expect, vi } from 'vitest';
import { Prisma, PrismaClient } from '@/generated/prisma/client';
import * as sqlite from '@/lib/sqlite-write';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { testDatabase } from '@/lib/test-database';
import { authenticate } from '@/lib/auth/credentials';
import { hashPassword } from '@/lib/auth/password';
import { readSession } from '@/lib/auth/session';
import { throttleKey, reserve } from '@/lib/auth/throttle';
import * as temporary from '@/lib/auth/temporary-password';
import { issueCredential } from './mutations';
import { administer } from './administration';
import { validateActivation } from '@/lib/auth/activation';
import { emailDomain, newAccount, type AccountInput } from './validation';
import { listUsers } from './queries';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
vi.mock('@/lib/auth/authorization', () => ({
  requireAdministrator: async () => actor,
  requireRole: async () => actor,
}));
const { db, file, close } = testDatabase();
const other = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
const password = randomBytes(24).toString('hex');
const secret = randomBytes(32).toString('hex');
const actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
const worker: AccountInput = { name: "  Jo O'Brien ", email: ' JO@Example.org ', role: 'WORKER' };
const create = (input: unknown, pw?: string) => issueCredential({ kind: 'create', input }, pw);
const replace = (id: string, revision: string, pw?: string) =>
  issueCredential({ kind: 'reissue', input: { id, revision } }, pw);
beforeAll(async () => {
  vi.stubEnv('LOGIN_THROTTLE_SECRET', secret);
  vi.stubEnv('USER_EMAIL_DOMAIN', '');
  await db.user.create({
    data: {
      id: actor.id,
      email: 'admin@example.org',
      name: 'Admin',
      role: 'ADMIN',
      passwordHash: await hashPassword(password),
    },
  });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await other.$disconnect();
  await close();
});
it('validates exact domain, normalization and input allowlist', async () => {
  expect(emailDomain('')).toBe('');
  expect(() => emailDomain('example.org')).toThrow();
  const schema = newAccount(emailDomain(' @CORP.EXAMPLE.ORG '));
  expect(schema.parse({ ...worker, email: ' A@CORP.EXAMPLE.ORG ' }).email).toBe(
    'a@corp.example.org',
  );
  for (const email of [
    'a@sub.corp.example.org',
    'a@notcorp.example.org',
    'a@corp.example.org.example',
    'invalid',
  ])
    expect(schema.safeParse({ ...worker, email }).success).toBe(false);
  for (const extra of [
    { role: 'root' },
    { name: '' },
    { name: 'a'.repeat(121) },
    { name: 'a\nb' },
    { createdBy: actor.id },
    { passwordHash: 'bad' },
    { isActive: false },
  ])
    expect((await create({ ...worker, ...extra })).ok).toBe(false);
  vi.stubEnv('USER_EMAIL_DOMAIN', '@corp.example.org');
  expect((await create(worker)).ok).toBe(false);
  vi.stubEnv('USER_EMAIL_DOMAIN', '');
});
it('creates exactly one account for duplicate requests and preserves audit metadata', async () => {
  const results = await Promise.all([
    create(worker),
    create({ ...worker, email: 'jo@example.org' }),
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results.find((r) => !r.ok)).toMatchObject({ field: 'email' });
  const result = results.find((r) => r.ok)!;
  const user = await db.user.findUniqueOrThrow({ where: { email: 'jo@example.org' } });
  expect(user).toMatchObject({
    name: "Jo O'Brien",
    role: 'WORKER',
    isActive: true,
    createdBy: actor.id,
    updatedBy: actor.id,
    lastLoginAt: null,
    passwordChangedAt: null,
    mustChangePassword: true,
  });
  expect(result.delivery).not.toHaveProperty('passwordHash');
  expect(user.passwordHash).not.toContain(result.delivery.password);
  expect(Math.abs(result.delivery.expires.getTime() - Date.now() - 86400000)).toBeLessThan(5000);
});
it('requires the acting password for ADMIN issuance and reissuance, even if the submitted role is forged', async () => {
  const input = { ...worker, email: 'other@example.org', role: 'ADMIN' };
  for (const pw of [undefined, 'incorrect'])
    expect(await create(input, pw)).toMatchObject({ ok: false, field: 'password' });
  expect((await create(input, password)).ok).toBe(true);
  const { rows, eligible } = await listUsers({ search: input.email });
  const id = rows[0]!.id,
    revision = eligible[id]!;
  expect((await replace(id, revision)).ok).toBe(false);
  expect(
    (await issueCredential({ kind: 'reissue', input: { id, revision, role: 'WORKER' } }, undefined))
      .ok,
  ).toBe(false);
  expect((await replace(id, revision, password)).ok).toBe(true);
  expect((await db.user.findUniqueOrThrow({ where: { id: actor.id } })).lastLoginAt).toBeNull();
});
it('revokes consumed grants, clears only the target throttle, and rejects stale or concurrent replacements', async () => {
  const email = 'reviewer@example.org';
  const result = await create({ ...worker, email, role: 'REVIEWER' });
  if (!result.ok) throw Error('Creation failed');
  const first = await listUsers({ search: email });
  const id = first.rows[0]!.id;
  const login = await authenticate(db, { email, password: result.delivery.password }, secret);
  if (login?.purpose !== 'PASSWORD_CHANGE') throw Error('grant missing');
  const token = { ...login, sub: id, started: Date.now(), version: login.sessionVersion };
  expect(await readSession(db, token)).not.toBeNull();
  expect((await replace(id, first.eligible[id]!)).ok).toBe(false);
  const key = throttleKey(email, secret);
  for (let i = 0; i < 5; i++) await reserve(db, key);
  await reserve(db, 'other');
  const revision = (await listUsers({ search: email })).eligible[id]!;
  const results = await Promise.all([replace(id, revision), replace(id, revision)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(await db.loginThrottle.count({ where: { key } })).toBe(0);
  expect(await db.loginThrottle.count({ where: { key: 'other' } })).toBe(1);
  expect(await readSession(db, token)).toBeNull();
  expect(await authenticate(db, { email, password: result.delivery.password }, secret)).toBeNull();
  const current = await db.user.findUniqueOrThrow({ where: { id } });
  expect(current).toMatchObject({ sessionVersion: 2, createdBy: actor.id, updatedBy: actor.id });
  await db.user.update({ where: { id }, data: { temporaryPasswordExpiresAt: new Date(0) } });
  const fresh = await replace(id, (await listUsers({ search: email })).eligible[id]!);
  if (!fresh.ok) throw Error('Reissuance failed');
  const grant = await authenticate(db, { email, password: fresh.delivery.password }, secret);
  expect(grant?.purpose).toBe('PASSWORD_CHANGE');
  const last = (await listUsers({ search: email })).eligible[id]!;
  await db.user.update({ where: { id }, data: { isActive: false } });
  expect((await replace(id, last)).ok).toBe(false);
  expect((await replace(actor.id, last, password)).ok).toBe(false);
});
it('rotates link and temporary credentials exclusively and verifies administrator issuance', async () => {
  const email = 'link-admin@example.org';
  const request = { kind: 'create' as const, input: { ...worker, email, role: 'ADMIN' } };
  expect((await issueCredential(request, undefined, 'link')).ok).toBe(false);
  const created = await issueCredential(request, password, 'link');
  if (!created.ok) throw Error(created.message);
  const id = (await listUsers({ search: email })).rows[0]!.id;
  const ref = async () => ({ id, revision: (await listUsers({ search: email })).eligible[id]! });
  const reissue = { kind: 'reissue' as const, input: await ref() };
  expect((await issueCredential(reissue, undefined, 'link')).ok).toBe(false);
  const rotated = await issueCredential(reissue, password, 'link');
  if (!rotated.ok) throw Error(rotated.message);
  expect(await validateActivation(db, created.delivery.token, secret)).toBe('invalid');
  const temporary = await replace(id, (await ref()).revision, password);
  if (!temporary.ok) throw Error(temporary.message);
  expect(await validateActivation(db, rotated.delivery.token, secret)).toBe('invalid');
  const replacement = await issueCredential(
    { kind: 'reissue', input: await ref() },
    password,
    'link',
  );
  if (!replacement.ok) throw Error(replacement.message);
  expect(
    await authenticate(db, { email, password: temporary.delivery.password }, secret),
  ).toBeNull();
  expect(await validateActivation(db, replacement.delivery.token, secret)).toBe('valid');
});
it.each(['role', 'email', 'deactivate'])('revokes pending links on %s changes', async (action) => {
  const email = action + '-link@example.org';
  const result = await issueCredential(
    { kind: 'create', input: { ...worker, email } },
    undefined,
    'link',
  );
  if (!result.ok) throw Error(result.message);
  const list = await listUsers({ search: email });
  const { id, name, role } = list.rows[0]!;
  const ref = { id, revision: list.revisions[id]! };
  const input =
    action === 'deactivate'
      ? { ...ref, action }
      : {
          ...ref,
          name,
          email: action === 'email' ? 'changed@example.org' : email,
          role: action === 'role' ? 'REVIEWER' : role,
        };
  expect((await administer(input, password)).ok).toBe(true);
  expect(await validateActivation(db, result.delivery.token, secret)).toBe('invalid');
  if (action === 'deactivate') {
    const current = await listUsers({ search: email });
    const activated = await issueCredential(
      { kind: 'activate', input: { id, revision: current.revisions[id]! } },
      undefined,
      'link',
    );
    if (!activated.ok) throw Error(activated.message);
    expect(await validateActivation(db, activated.delivery.token, secret)).toBe('valid');
    expect(await validateActivation(db, result.delivery.token, secret)).toBe('invalid');
  }
});
it('retries issuance without generating a second credential', async () => {
  const generate = vi.spyOn(temporary, 'generateTemporaryPassword');
  const reservation = vi.spyOn(sqlite, 'reserveWriter').mockRejectedValueOnce(
    new Prisma.PrismaClientKnownRequestError('conflict', {
      code: 'P2034',
      clientVersion: Prisma.prismaVersion.client,
    }),
  );
  try {
    const email = 'retry@example.org';
    const result = await create({ ...worker, email });
    expect(result.ok).toBe(true);
    expect(reservation).toHaveBeenCalledTimes(2);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await db.user.count({ where: { email } })).toBe(1);
  } finally {
    reservation.mockRestore();
    generate.mockRestore();
  }
});

it('rechecks actor revocation after hashing on a separate connection', async () => {
  const generate = temporary.generateTemporaryPassword;
  const spy = vi.spyOn(temporary, 'generateTemporaryPassword').mockImplementationOnce(async () => {
    const result = await generate();
    await other.user.update({
      where: { id: actor.id },
      data: { sessionVersion: { increment: 1 } },
    });
    return result;
  });
  try {
    expect((await create({ ...worker, email: 'late@example.org' })).ok).toBe(false);
    expect(await db.user.count({ where: { email: 'late@example.org' } })).toBe(0);
  } finally {
    spy.mockRestore();
  }
});
