import { randomBytes, createHash } from 'node:crypto';
import { afterAll, it, expect, vi } from 'vitest';
import { PrismaClient } from '@/generated/prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { testDatabase } from '@/lib/test-database';
import { generateActivation, validateActivation, completeActivation } from './activation';
import { authenticate } from './credentials';
import { changePassword } from './change-password';
import { readSession } from './session';
import * as passwords from './password';

vi.mock('server-only', () => ({}));
const { db, file, close } = testDatabase();
const other = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
const secret = randomBytes(32).toString('hex');
const password = randomBytes(24).toString('hex');
afterAll(async () => {
  await other.$disconnect();
  await close();
});

async function invite() {
  const { token, credentials } = await generateActivation();
  const user = await db.user.create({
    data: { email: crypto.randomUUID() + '@example.org', name: 'Worker', ...credentials },
  });
  return { user, token };
}
const complete = (token: unknown) => completeActivation(db, token, password, password, secret);
it('stores a unique digest for 24 hours and permits repeated non-consuming validation', async () => {
  const start = Date.now();
  const { user, token } = await invite();
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(user.activationTokenHash).toBe(createHash('sha256').update(token).digest('hex'));
  expect(JSON.stringify(user).includes(token)).toBe(false);
  expect(user.activationExpiresAt!.getTime()).toBeGreaterThanOrEqual(start + 86400000);
  expect(user.activationExpiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + 86400000);
  for (let i = 0; i < 20; i++) expect(await validateActivation(db, token, secret)).toBe('valid');
  expect(await validateActivation(db, token, secret)).toBe('limited');
  expect(await completeActivation(db, token, 'short', 'short', secret)).toBe('policy');
  expect(await completeActivation(db, token, password, 'different', secret)).toBe('mismatch');
  expect(await complete(token)).toBe('changed');
  expect(await complete(token)).toBe('invalid');
  expect(await validateActivation(db, token, secret)).toBe('invalid');
  expect(await db.user.findUnique({ where: { id: user.id } })).toMatchObject({
    mustChangePassword: false,
    activationTokenHash: null,
    activationExpiresAt: null,
    sessionVersion: 1,
    updatedBy: user.id,
    lastLoginAt: null,
    passwordChangedAt: expect.any(Date),
  });
  expect((await authenticate(db, { email: user.email, password }, secret))?.purpose).toBe('NORMAL');
});
it('rejects malformed, unknown, inactive and expired invitations', async () => {
  const { user, token } = await invite();
  for (const value of [undefined, '', token + 'x', 'a'.repeat(43)])
    expect(await complete(value)).toBe('invalid');
  const where = { id: user.id };
  await db.user.update({ where, data: { isActive: false } });
  expect(await complete(token)).toBe('invalid');
  await db.user.update({ where, data: { isActive: true, activationExpiresAt: new Date() } });
  expect(await complete(token)).toBe('invalid');
});
it('blocks bypass through temporary or restricted sign-in and limits setup attempts', async () => {
  const { user, token } = await invite();
  const grant = {
    id: user.id,
    version: 0,
    deadline: Date.now() + 60000,
    purpose: 'PASSWORD_CHANGE' as const,
  };
  expect(
    await readSession(db, {
      ...grant,
      sub: user.id,
      started: Date.now(),
      credentialExpiry: grant.deadline,
    }),
  ).toBeNull();
  expect(await changePassword(db, grant, password, password)).toBe('expired');
  expect(await authenticate(db, { email: user.email, password: token }, secret)).toBeNull();
  for (let i = 0; i < 5; i++)
    expect(await completeActivation(db, token, 'short', 'short', secret)).toBe('policy');
  expect(await complete(token)).toBe('limited');
});
it('accepts exactly one concurrent setup across database connections', async () => {
  const { token } = await invite();
  const results = await Promise.all(
    [db, other].map((client) => completeActivation(client, token, password, password, secret)),
  );
  expect(results.sort()).toEqual(['changed', 'invalid']);
});
it('checks expiry again after hashing', async () => {
  const { user, token } = await invite();
  const hash = passwords.hashPassword;
  const spy = vi.spyOn(passwords, 'hashPassword').mockImplementationOnce(async (p) => {
    const result = await hash(p);
    await other.user.update({ where: { id: user.id }, data: { activationExpiresAt: new Date(0) } });
    return result;
  });
  try {
    expect(await complete(token)).toBe('invalid');
    expect(spy).toHaveBeenCalledOnce();
  } finally {
    spy.mockRestore();
  }
});
