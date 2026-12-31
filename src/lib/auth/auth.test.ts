import { testDatabase } from '@/lib/test-database';
import { randomBytes } from 'node:crypto';
import { afterAll, expect, it, vi } from 'vitest';
import { administrator, credentials } from './validation';
import { authEnvironment } from './environment';
import { bootstrapAdmin } from './admin';
import { authenticate } from './credentials';
import { hashPassword, verifyPassword } from './password';
import { allowed, readSession } from './session';
import { reserve } from './throttle';
import { checkSessionRevocation } from './test-session-revocation';

const database = testDatabase();
const { db, close } = database;
const secret = randomBytes(32).toString('hex');
const input = {
  email: ' Demo@Example.org ',
  name: 'Demo',
  password: randomBytes(24).toString('hex'),
};
afterAll(close);
it('validates secrets and allows plain HTTP only on loopback', () => {
  const env = {
    NEXTAUTH_URL: 'https://example.org',
    NEXTAUTH_SECRET: secret,
    LOGIN_THROTTLE_SECRET: randomBytes(32).toString('hex'),
  };
  expect(authEnvironment.safeParse(env).success).toBe(true);
  for (const changes of [
    { NEXTAUTH_URL: 'http://example.org' },
    { NEXTAUTH_URL: 'invalid' },
    { NEXTAUTH_SECRET: 'weak' },
    { LOGIN_THROTTLE_SECRET: secret },
    { NEXTAUTH_SECRET: undefined },
  ])
    expect(authEnvironment.safeParse({ ...env, ...changes }).success).toBe(false);
});
it('normalizes email while preserving passwords and enforcing provisioning limits', () => {
  expect(credentials.parse({ ...input, password: ' x ' })).toEqual({
    email: 'demo@example.org',
    password: ' x ',
  });
  for (const password of ['', 'a'.repeat(14), 'passwordpassword', 'xy'.repeat(65)])
    expect(administrator.safeParse({ ...input, password }).success).toBe(false);
  for (const n of [15, 128])
    expect(administrator.safeParse({ ...input, password: '🙂'.repeat(n - 1) + 'x' }).success).toBe(
      true,
    );
  for (const email of ['', 'bad', 'x'.repeat(254) + '@example.org'])
    expect(credentials.safeParse({ ...input, email }).success).toBe(false);
});
it('uses independent Argon2id salts and fails closed for damaged encodings', async () => {
  const first = await hashPassword(input.password);
  expect(first).toMatch(/^\$argon2id\$/);
  expect(await hashPassword(input.password)).not.toBe(first);
  await expect(verifyPassword('broken', input.password)).rejects.toThrow();
});
it('reserves exactly five slots concurrently and permits a retry at cooldown expiry', async () => {
  const now = Date.now();
  const accepted = await database.onPeer(() =>
    Promise.all(
      Array.from({ length: 8 }, (_, i) => reserve(i % 2 ? database.db : db, 'test', now)),
    ),
  );
  expect(accepted.filter(Boolean)).toHaveLength(5);
  expect(await reserve(db, 'test', now + 899999)).toBe(false);
  expect(await reserve(db, 'test', now + 900000)).toBe(true);
});
it('starts the full cooldown on the fifth attempt even near the window boundary', async () => {
  const start = Date.now();
  const fifth = start + 899999;
  for (let i = 0; i < 4; i++) expect(await reserve(db, 'late', start)).toBe(true);
  expect(await reserve(db, 'late', fifth)).toBe(true);
  expect(await reserve(db, 'late', fifth + 899999)).toBe(false);
  expect(await reserve(db, 'late', fifth + 900000)).toBe(true);
});
it('requires explicit membership for every role', () => {
  for (const role of ['ADMIN', 'WORKER', 'REVIEWER'] as const) {
    expect(allowed(role, [role])).toBe(true);
    expect(allowed(role, [])).toBe(false);
    expect(allowed(role, ['REVIEWER'])).toBe(role === 'REVIEWER');
  }
});
it('creates only one initial administrator across competing connections', async () => {
  const isolated = testDatabase();
  try {
    const results = await Promise.all([
      bootstrapAdmin(isolated.db, input),
      isolated.onPeer(() => bootstrapAdmin(isolated.db, { ...input, email: 'peer@example.org' })),
    ]);
    expect(results.sort()).toEqual([false, true]);
    const admins = await isolated.db.user.findMany({ where: { role: 'ADMIN' } });
    expect(admins).toHaveLength(1);
    expect(await verifyPassword(admins[0]?.passwordHash, input.password)).toBe(true);
  } finally {
    await isolated.close();
  }
});

it('checks bootstrap, login, expiry and atomic revocation', async () => {
  expect(await bootstrapAdmin(db, input)).toBe(true);
  const original = await db.user.findFirstOrThrow();
  expect(await authenticate(db, { ...input, password: 'wrong' }, secret)).toBeNull();
  expect(await authenticate(db, { ...input, email: 'unknown@example.com' }, secret)).toBeNull();
  expect((await db.user.findFirstOrThrow()).lastLoginAt).toBeNull();
  const user = await authenticate(db, input, secret);
  const loggedIn = await db.user.findFirstOrThrow();
  expect(loggedIn.lastLoginAt).toBeInstanceOf(Date);
  expect(loggedIn.updatedAt).toEqual(original.updatedAt);
  expect(loggedIn.updatedBy).toBe(original.updatedBy);
  expect(user).toMatchObject({ sessionVersion: 0 });
  const id = user!.id;
  const token = { sub: id, started: 1000, version: 0 };
  expect((await readSession(db, token, 7200999))?.user).toEqual({
    id,
    email: 'demo@example.org',
    name: 'Demo',
    role: 'ADMIN',
  });
  expect(await readSession(db, token, 7201000)).toBeNull();
  expect(await readSession(db, { ...token, version: 1 }, 1000)).toBeNull();
  await db.user.update({ where: { id }, data: { isActive: false } });
  expect(await authenticate(db, input, secret)).toBeNull();
  expect(await bootstrapAdmin(db, { ...input, email: 'new@example.org' })).toBe(false);
  await db.user.update({ where: { id }, data: { isActive: true } });
  expect(await readSession(db, token, 1000)).toBeNull();
  await db.user.update({ where: { id }, data: { role: 'WORKER' } });
  await db.user.update({ where: { id }, data: { passwordHash: await hashPassword(secret) } });
  expect((await db.user.findUniqueOrThrow({ where: { id } })).sessionVersion).toBe(4);
});
it('rolls back session revocation with the account edit and revokes exactly once on commit', async () => {
  const { id } = await db.user.create({
    data: { name: 'Rollback', email: 'rollback@example.org', passwordHash: 'unused' },
  });
  const token = { sub: id, started: 1000, version: 0 };
  const data = { role: 'REVIEWER' as const, passwordHash: 'changed' };
  await expect(
    db.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data });
      expect((await tx.user.findUniqueOrThrow({ where: { id } })).sessionVersion).toBe(1);
      throw new Error('abort account edit');
    }),
  ).rejects.toThrow('abort account edit');
  expect((await readSession(db, token, 1001))?.user?.role).toBe('WORKER');
  await db.user.update({ where: { id }, data });
  expect(await readSession(db, token, 1001)).toBeNull();
  expect((await db.user.findUniqueOrThrow({ where: { id } })).sessionVersion).toBe(1);
});

it('checks session revocation across account edits', () => checkSessionRevocation(db));
it.each(['NORMAL', 'PASSWORD_CHANGE'] as const)(
  'rejects a %s session that expires during the account lookup',
  async (purpose) => {
    const restricted = purpose === 'PASSWORD_CHANGE';
    const { id } = await db.user.create({
      data: {
        name: 'Expiry',
        email: restricted ? 'restricted@example.org' : 'normal@example.org',
        passwordHash: 'unused',
        mustChangePassword: restricted,
      },
    });
    const started = Date.now();
    const deadline = started + (restricted ? 900000 : 7200000);
    const token = { sub: id, started, version: 0, purpose, credentialExpiry: started + 86400000 };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(deadline - 1);
      expect((await readSession(db, token))?.purpose).toBe(purpose);
      const pending = readSession(db, token);
      vi.setSystemTime(deadline);
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  },
);
it('enforces database constraints and rolls back invalid changes', async () => {
  const data = { name: 'Test', email: 'other@example.org', passwordHash: 'fixture' };
  await expect(
    db.$transaction([db.user.create({ data }), db.user.create({ data })]),
  ).rejects.toThrow();
  expect(await db.user.count({ where: { email: data.email } })).toBe(0);
  await expect(db.user.create({ data: { ...data, email: 'Upper@example.org' } })).rejects.toThrow();
  await expect(db.user.create({ data: { ...data, createdBy: 'missing' } })).rejects.toThrow();
  await db.user.create({ data });
  await expect(
    db.$executeRaw`UPDATE User SET role='UNKNOWN' WHERE email=${data.email}`,
  ).rejects.toThrow();
});
