import { randomBytes } from 'node:crypto';
import { afterAll, it, expect, vi } from 'vitest';
import { PrismaClient } from '@/generated/prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { testDatabase } from '@/lib/test-database';
import { generateTemporaryPassword } from './temporary-password';
import { authenticate } from './credentials';
import { readSession } from './session';
import { changePassword } from './change-password';
import * as passwords from './password';

const { db, file, close } = testDatabase();
const other = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
afterAll(async () => {
  await other.$disconnect();
  await close();
});
const secret = randomBytes(32).toString('hex');
const permanent = randomBytes(24).toString('hex');
async function provision() {
  const { password, credentials } = await generateTemporaryPassword();
  const email = randomBytes(8).toString('hex') + '@example.org';
  const user = await db.user.create({
    data: { name: 'Temporary admin', email, role: 'ADMIN', ...credentials },
  });
  return { input: { email, password }, user, where: { id: user.id } };
}
async function restricted() {
  const account = await provision();
  const auth = await authenticate(db, account.input, secret);
  if (auth?.purpose !== 'PASSWORD_CHANGE') throw Error('missing restricted grant');
  const token = { ...auth, sub: auth.id, version: auth.sessionVersion, started: Date.now() };
  const grant = await readSession(db, token);
  if (grant?.purpose !== 'PASSWORD_CHANGE') throw Error('missing restricted session');
  return { ...account, grant, token };
}
it('generates 24-hour credentials and permits one concurrent sign-in', async () => {
  const { input, user, where } = await provision();
  expect(input.password).toMatch(/^[A-Za-z0-9_-]{24}$/);
  expect(user.passwordHash).toMatch(/^\$argon2id\$/);
  expect(Math.abs(user.temporaryPasswordExpiresAt!.getTime() - Date.now() - 86400000)).toBeLessThan(
    5000,
  );
  const results = await Promise.all(
    [db, other].map((client) => authenticate(client, input, secret)),
  );
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(await authenticate(db, input, secret)).toBeNull();
  expect(await db.user.findUniqueOrThrow({ where })).toMatchObject({
    mustChangePassword: true,
    temporaryPasswordExpiresAt: null,
    lastLoginAt: null,
    sessionVersion: 1,
  });
});
it('fails closed for wrong, inactive, expired and inconsistent credentials', async () => {
  const { input, where } = await provision();
  expect(await authenticate(db, { ...input, password: 'wrong' }, secret)).toBeNull();
  await db.user.update({ where, data: { isActive: false } });
  expect(await authenticate(db, input, secret)).toBeNull();
  await db.user.update({ where, data: { isActive: true, temporaryPasswordExpiresAt: new Date() } });
  expect(await authenticate(db, input, secret)).toBeNull();
  await db.user.update({ where, data: { mustChangePassword: false } });
  expect(await authenticate(db, input, secret)).toBeNull();
});
it('binds restricted sessions to both deadlines and denies legacy or malformed tokens', async () => {
  const { grant, token } = await restricted();
  expect(grant.user).toBeUndefined();
  expect(grant.deadline).toBe(token.started + 900000);
  expect(await readSession(db, token, grant.deadline)).toBeNull();
  const short = { ...token, credentialExpiry: token.started + 1000 };
  expect((await readSession(db, short, token.started + 999))?.deadline).toBe(
    short.credentialExpiry,
  );
  expect(await readSession(db, short, short.credentialExpiry)).toBeNull();
  for (const purpose of ['NORMAL', 'unknown', undefined])
    expect(await readSession(db, { ...token, purpose })).toBeNull();
  expect(await readSession(db, { ...token, credentialExpiry: undefined })).toBeNull();
});
it('enforces policy, rejects reuse and allows just one permanent change', async () => {
  const { grant, token, input, where } = await restricted();
  expect(await changePassword(db, grant, 'short', 'short')).toBe('policy');
  expect(await changePassword(db, grant, permanent, 'different')).toBe('mismatch');
  expect(await changePassword(db, grant, input.password, input.password)).toBe('reuse');
  const outcomes = await Promise.all(
    [db, other].map((client) => changePassword(client, grant, permanent, permanent)),
  );
  expect(outcomes.sort()).toEqual(['changed', 'expired']);
  const user = await db.user.findUniqueOrThrow({ where });
  expect(user).toMatchObject({
    sessionVersion: 2,
    mustChangePassword: false,
    updatedBy: user.id,
    lastLoginAt: null,
    temporaryPasswordExpiresAt: null,
  });
  expect(user.passwordChangedAt).toEqual(user.updatedAt);
  expect(await readSession(db, token)).toBeNull();
  expect(await authenticate(db, input, secret)).toBeNull();
  expect((await authenticate(db, { ...input, password: permanent }, secret))?.purpose).toBe(
    'NORMAL',
  );
});
it.each(['expiry', 'deactivation', 'replacement', 'revocation'])(
  'checks %s after hashing',
  async (event) => {
    const { grant, where } = await restricted();
    const realHash = passwords.hashPassword;
    const replacement = await generateTemporaryPassword();
    const spy = vi.spyOn(passwords, 'hashPassword').mockImplementationOnce(async (value) => {
      const result = await realHash(value);
      if (event === 'expiry')
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, grant.deadline - Date.now() + 5)),
        );
      else
        await other.user.update({
          where,
          data:
            event === 'replacement'
              ? replacement.credentials
              : event === 'deactivation'
                ? { isActive: false }
                : { sessionVersion: { increment: 1 } },
        });
      return result;
    });
    try {
      if (event === 'expiry') grant.deadline = Date.now() + 500;
      expect(await changePassword(db, grant, permanent, permanent)).toBe('expired');
      expect(spy).toHaveBeenCalledOnce();
      expect((await db.user.findUniqueOrThrow({ where })).mustChangePassword).toBe(true);
    } finally {
      spy.mockRestore();
    }
  },
);
