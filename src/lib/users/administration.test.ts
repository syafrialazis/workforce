import { randomBytes } from 'node:crypto';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { testDatabase } from '@/lib/test-database';
import { hashPassword } from '@/lib/auth/password';
import { issueCredential } from './mutations';
import { reserve, throttleKey } from '@/lib/auth/throttle';
import { authenticate } from '@/lib/auth/credentials';
import { changePassword } from '@/lib/auth/change-password';
import { readSession } from '@/lib/auth/session';
import { administer } from './administration';
import { listUsers } from './queries';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return database.db;
  },
}));
vi.mock('@/lib/auth/authorization', () => ({
  requireAdministrator: async () => actor,
  requireRole: async () => actor,
}));
let database: ReturnType<typeof testDatabase>;
let db: PrismaClient;
const password = randomBytes(24).toString('hex');
const secret = randomBytes(32).toString('hex');
const actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
beforeEach(async () => {
  database = testDatabase();
  db = database.db;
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
afterEach(async () => {
  vi.unstubAllEnvs();
  await database.close();
});

async function snapshot(id: string) {
  const list = await listUsers({ limit: 50 });
  const { name, email, role } = list.rows.find((row) => row.id === id)!;
  return { id, name, email, role, revision: list.revisions[id]! };
}
const add = async (email: string) =>
  db.user.create({ data: { name: 'Test', email, passwordHash: await hashPassword(password) } });
it('only permits self display name changes and rejects injected properties', async () => {
  const self = await snapshot(actor.id);
  for (const changes of [
    {},
    { name: ' ' },
    { email: 'a@example.org' },
    { role: 'WORKER' },
    { isActive: false },
    { updatedBy: 'other' },
  ])
    expect((await administer({ ...self, ...changes }, password)).ok).toBe(false);
  expect((await administer({ ...self, name: 'New name' })).ok).toBe(true);
  expect(await db.user.findUnique({ where: { id: actor.id } })).toMatchObject({
    sessionVersion: 0,
    updatedBy: actor.id,
  });
});
it('normalizes changed emails, checks domain, uniqueness and verification and revokes sessions', async () => {
  const before = await add('legacy@other.org');
  vi.stubEnv('USER_EMAIL_DOMAIN', '@example.org');
  try {
    const original = await snapshot(before.id);
    expect((await administer({ ...original, name: 'Renamed' })).ok).toBe(true);
    const current = await snapshot(before.id);
    for (const email of ['another@other.org', 'admin@example.org', 'invalid'])
      expect((await administer({ ...current, email }, password)).ok).toBe(false);
    const change = { ...current, email: ' NEW@EXAMPLE.ORG ' };
    expect((await administer(change, 'bad')).ok).toBe(false);
    expect((await administer(change, password)).ok).toBe(true);
    expect(await db.user.findUnique({ where: { id: before.id } })).toMatchObject({
      email: 'new@example.org',
      passwordHash: before.passwordHash,
      sessionVersion: 1,
      updatedBy: actor.id,
    });
  } finally {
    vi.stubEnv('USER_EMAIL_DOMAIN', '');
  }
});
it('only accepts one concurrent edit and rejects stale retries', async () => {
  const target = await snapshot((await add('race@example.org')).id);
  const results = await Promise.all([
    administer({ ...target, name: 'First' }),
    database.onPeer(() => administer({ ...target, name: 'Second' })),
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect((await administer({ ...target, name: 'Late' })).ok).toBe(false);
  expect(await snapshot(target.id)).toMatchObject({ name: results[0].ok ? 'First' : 'Second' });
});

async function reference(id: string) {
  const { revision } = await snapshot(id);
  return { id, revision };
}
async function disable(id: string, pw?: string) {
  return administer({ ...(await reference(id)), action: 'deactivate' }, pw);
}
async function activate(id: string, pw?: string) {
  return issueCredential({ kind: 'activate', input: await reference(id) }, pw);
}
it('requires verification in both directions for administrator role changes and rejects self deactivation', async () => {
  const { id } = await add('roles@example.org');
  expect((await disable(actor.id, password)).ok).toBe(false);
  const promote = { ...(await snapshot(id)), role: 'ADMIN' };
  expect((await administer(promote)).ok).toBe(false);
  expect((await administer(promote, password)).ok).toBe(true);
  const demote = { ...(await snapshot(id)), role: 'REVIEWER' };
  expect((await administer(demote)).ok).toBe(false);
  expect((await administer(demote, password)).ok).toBe(true);
  expect((await administer({ ...(await snapshot(id)), role: 'WORKER' })).ok).toBe(true);
  expect(await db.user.findUnique({ where: { id } })).toMatchObject({
    sessionVersion: 3,
    role: 'WORKER',
  });
});
it.each(['ADMIN', 'WORKER'] as const)(
  'reactivation replaces credentials and never restores a %s session',
  async (role) => {
    const { id, email } = await add(role.toLowerCase() + '-status@example.org');
    await db.user.update({ where: { id }, data: { role } });
    const current = await db.user.findUniqueOrThrow({ where: { id } });
    const token = { sub: id, started: Date.now(), version: current.sessionVersion };
    expect(await readSession(db, token)).not.toBeNull();
    expect((await activate(id, password)).ok).toBe(false);
    if (role === 'ADMIN') expect((await disable(id)).ok).toBe(false);
    const pw = role === 'ADMIN' ? password : undefined;
    expect((await disable(id, pw)).ok).toBe(true);
    expect((await disable(id, pw)).ok).toBe(false);
    expect(await readSession(db, token)).toBeNull();
    expect(await authenticate(db, { email, password }, secret)).toBeNull();
    if (role === 'ADMIN') expect((await activate(id)).ok).toBe(false);
    const result = await activate(id, pw);
    if (!result.ok) throw Error(result.message);
    expect(await readSession(db, token)).toBeNull();
    expect(await authenticate(db, { email, password }, secret)).toBeNull();
    expect(
      (await authenticate(db, { email, password: result.delivery.password }, secret))?.purpose,
    ).toBe('PASSWORD_CHANGE');
  },
);

it('resets established passwords only with verification, preserving history and allowing recovery', async () => {
  const { id, email } = await add('reset@example.org');
  const changed = new Date(1700000000000);
  await db.user.update({ where: { id }, data: { passwordChangedAt: changed } });
  const input = await reference(id);
  const reset = (pw?: string) => issueCredential({ kind: 'reset', input }, pw);
  expect(
    (await issueCredential({ kind: 'reset', input: await reference(actor.id) }, password)).ok,
  ).toBe(false);
  expect((await issueCredential({ kind: 'reissue', input }, password)).ok).toBe(false);
  expect((await reset()).ok).toBe(false);
  const token = { sub: id, version: 0, started: Date.now() };
  expect(await readSession(db, token)).not.toBeNull();
  const result = await reset(password);
  if (!result.ok) throw Error(result.message);
  expect(await readSession(db, token)).toBeNull();
  expect(await authenticate(db, { email, password }, secret)).toBeNull();
  expect(
    (await authenticate(db, { email, password: result.delivery.password }, secret))?.purpose,
  ).toBe('PASSWORD_CHANGE');
  expect((await issueCredential({ kind: 'reset', input: await reference(id) }, password)).ok).toBe(
    false,
  );
  const replacement = await issueCredential(
    { kind: 'reissue', input: await reference(id) },
    undefined,
  );
  expect(replacement.ok).toBe(true);
  expect(await db.user.findUnique({ where: { id } })).toMatchObject({
    passwordChangedAt: changed,
    mustChangePassword: true,
    updatedBy: actor.id,
  });
});
it('invalidates an unused temporary password on deactivation and clears throttling on activation', async () => {
  const email = 'pending@example.org';
  const created = await issueCredential(
    { kind: 'create', input: { name: 'Pending', email, role: 'WORKER' } },
    undefined,
  );
  if (!created.ok) throw Error(created.message);
  const { id } = await db.user.findUniqueOrThrow({ where: { email } });
  expect((await disable(id)).ok).toBe(true);
  expect(
    (await db.user.findUniqueOrThrow({ where: { id } })).temporaryPasswordExpiresAt,
  ).toBeNull();
  const ref = await reference(id);
  for (const kind of ['reset', 'reissue'] as const)
    expect((await issueCredential({ kind, input: ref }, password)).ok).toBe(false);
  const key = throttleKey(email, secret);
  for (let i = 0; i < 5; i++) await reserve(db, key);
  const activated = await activate(id);
  if (!activated.ok) throw Error(activated.message);
  expect(await db.loginThrottle.count({ where: { key } })).toBe(0);
  expect(await authenticate(db, { email, password: created.delivery.password }, secret)).toBeNull();
  expect(
    (await authenticate(db, { email, password: activated.delivery.password }, secret))?.purpose,
  ).toBe('PASSWORD_CHANGE');
});
it('supports administration after completing the first password change', async () => {
  const email = 'onboarding@example.org';
  const created = await issueCredential(
    { kind: 'create', input: { name: 'New worker', email, role: 'WORKER' } },
    undefined,
  );
  if (!created.ok) throw Error(created.message);
  const auth = await authenticate(db, { email, password: created.delivery.password }, secret);
  if (auth?.purpose !== 'PASSWORD_CHANGE') throw Error('Missing temporary login');
  const { id } = auth;
  const grant = await readSession(db, {
    ...auth,
    sub: id,
    version: auth.sessionVersion,
    started: Date.now(),
  });
  if (grant?.purpose !== 'PASSWORD_CHANGE') throw Error('Missing restricted session');
  expect(await changePassword(db, grant, password, password)).toBe('changed');
  const saved = await db.user.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } });
  expect(await db.user.count({ where: { id, updatedAt: saved.updatedAt } })).toBe(1);
  const original = await snapshot(id);
  expect((await administer({ ...original, name: 'Renamed worker' })).ok).toBe(true);
  const login = await authenticate(db, { email, password }, secret);
  if (!login) throw Error('Missing permanent login');
  const token = { sub: id, version: login.sessionVersion, started: Date.now() };
  expect(await readSession(db, token)).not.toBeNull();
  expect((await administer({ ...(await snapshot(id)), role: 'ADMIN' }, password)).ok).toBe(true);
  expect(await readSession(db, token)).toBeNull();
  expect((await disable(id, password)).ok).toBe(true);
  expect((await activate(id, password)).ok).toBe(true);
});

it.each(['promote', 'reset'])('allows %s against legacy UTC timestamps once', async (operation) => {
  const { id } = await add('legacy-' + operation + '@example.org');
  await db.$executeRaw`UPDATE User SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ${id}`;
  const original = await snapshot(id);
  const input = await reference(id);
  const apply = () =>
    operation === 'reset'
      ? issueCredential({ kind: 'reset', input }, password)
      : administer({ ...original, role: 'ADMIN' }, password);
  expect((await apply()).ok).toBe(true);
  expect((await apply()).ok).toBe(false);
  if (operation === 'promote') expect((await disable(id, password)).ok).toBe(true);
});

it('rejects an intervening name edit even when the session version is unchanged', async () => {
  const { id } = await add('intervening@example.org');
  const original = await snapshot(id);
  const mutations = await import('./mutations');
  const verify = mutations.verifyAdministrator;
  const spy = vi.spyOn(mutations, 'verifyAdministrator').mockImplementationOnce(async (...args) => {
    const verified = await verify(...args);
    await database.onPeer(() =>
      database.db.user.update({ where: { id }, data: { name: 'Concurrent edit' } }),
    );
    return verified;
  });
  try {
    expect((await administer({ ...original, role: 'ADMIN' }, password)).ok).toBe(false);
    expect(spy).toHaveBeenCalledOnce();
    expect(await db.user.findUnique({ where: { id } })).toMatchObject({
      name: 'Concurrent edit',
      role: 'WORKER',
      sessionVersion: 0,
    });
  } finally {
    spy.mockRestore();
  }
});
it('cannot lose both permanent administrators when they deactivate each other', async () => {
  const second = await add('peer@example.org');
  await database.onPeer(() =>
    database.db.user.update({ where: { id: second.id }, data: { role: 'ADMIN' } }),
  );
  const first = actor.id;
  const firstRef = await reference(first);
  const secondRef = await reference(second.id);
  const auth = await import('@/lib/auth/authorization');
  const stub = vi
    .spyOn(auth, 'requireAdministrator')
    .mockResolvedValueOnce(actor as Awaited<ReturnType<typeof auth.requireAdministrator>>)
    .mockResolvedValueOnce({ ...actor, id: second.id, version: 1 } as Awaited<
      ReturnType<typeof auth.requireAdministrator>
    >);
  try {
    const outcomes = await Promise.all([
      administer({ ...secondRef, action: 'deactivate' }, password),
      database.onPeer(() => administer({ ...firstRef, action: 'deactivate' }, password)),
    ]);
    expect(outcomes.filter((result) => result.ok)).toHaveLength(1);
    expect(
      await db.user.count({ where: { role: 'ADMIN', isActive: true, mustChangePassword: false } }),
    ).toBe(1);
  } finally {
    stub.mockRestore();
  }
});
