import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { PrismaClient } from '../src/generated/prisma/client.ts';
import {
  completeActivation,
  generateActivation,
  validateActivation,
} from '../src/lib/auth/activation.ts';
import { changePassword } from '../src/lib/auth/change-password.ts';
import { authenticate } from '../src/lib/auth/credentials.ts';
import { readSession } from '../src/lib/auth/session.ts';
import { generateTemporaryPassword } from '../src/lib/auth/temporary-password.ts';

// Hold the row without changing it. A stale predicate checked before the wait
// must not authorize a write after expiry.
async function afterLockWait<T>(
  db: PrismaClient,
  id: string,
  deadline: number,
  attempt: () => Promise<T>,
) {
  const { pending } = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
    const pending = attempt();
    while (true) {
      const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS (SELECT FROM pg_stat_activity
          WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS waiting
      `;
      assert.ok(Date.now() < deadline, 'Credential write did not reach the lock before expiry');
      if (row?.waiting) break;
      await delay(20);
    }
    await delay(deadline - Date.now() + 25);
    return { pending };
  });
  return pending;
}

export async function checkCredentialLifecycle(db: PrismaClient, secret: string) {
  const email = 'activation@example.invalid';
  const invitation = await generateActivation();
  const password = randomBytes(24).toString('hex');
  const account = await db.user.create({
    data: { name: 'Worker', role: 'WORKER', email, ...invitation.credentials },
  });
  const where = { id: account.id };
  const complete = () => completeActivation(db, invitation.token, password, password, secret);
  assert.equal(await validateActivation(db, invitation.token, secret), 'valid');
  const expiry = Date.now() + 1500;
  await db.user.update({ where, data: { activationExpiresAt: new Date(expiry) } });
  assert.equal(await afterLockWait(db, account.id, expiry, complete), 'invalid');
  await db.user.update({
    where,
    data: { activationExpiresAt: invitation.credentials.activationExpiresAt },
  });
  assert.deepEqual((await Promise.all([complete(), complete()])).sort(), ['changed', 'invalid']);
  assert.equal(await complete(), 'invalid');
  const activated = await db.user.findUniqueOrThrow({ where });
  assert.equal(activated.sessionVersion, account.sessionVersion + 1);
  assert.equal(activated.activationTokenHash, null);
  assert.equal(activated.activationExpiresAt, null);
  assert.deepEqual(activated.passwordChangedAt, activated.updatedAt);

  const temporary = await generateTemporaryPassword();
  const login = () => authenticate(db, { email, password: temporary.password }, secret);
  const expires = Date.now() + 1500;
  await db.user.update({
    where,
    data: { ...temporary.credentials, temporaryPasswordExpiresAt: new Date(expires) },
  });
  assert.equal(await afterLockWait(db, account.id, expires, login), null);
  await db.user.update({ where, data: temporary.credentials });
  const attempts = await Promise.all([login(), login()]);
  const grant = attempts.find(Boolean);
  assert.ok(grant?.purpose === 'PASSWORD_CHANGE');
  assert.equal(attempts.filter(Boolean).length, 1);
  assert.equal(await login(), null);
  const started = Date.now();
  const token = {
    sub: grant.id,
    version: grant.sessionVersion,
    started,
    purpose: grant.purpose,
    credentialExpiry: grant.credentialExpiry,
  };
  const restricted = await readSession(db, token, started + 899999);
  assert.equal(restricted?.purpose, 'PASSWORD_CHANGE');
  assert.equal(restricted.user, undefined);
  assert.equal(await readSession(db, token, started + 900000), null);
  assert.equal(
    await readSession(db, { ...token, credentialExpiry: started + 1 }, started + 1),
    null,
  );
  assert.equal(await readSession(db, { ...token, purpose: 'NORMAL' }), null);
  const replacement = randomBytes(24).toString('hex');
  const change = (deadline: number) =>
    changePassword(
      db,
      {
        id: grant.id,
        purpose: 'PASSWORD_CHANGE',
        version: grant.sessionVersion,
        deadline,
      },
      replacement,
      replacement,
    );
  const deadline = Date.now() + 1500;
  assert.equal(await afterLockWait(db, account.id, deadline, () => change(deadline)), 'expired');
  const valid = Date.now() + 60000;
  assert.deepEqual((await Promise.all([change(valid), change(valid)])).sort(), [
    'changed',
    'expired',
  ]);
  const final = await db.user.findUniqueOrThrow({ where });
  assert.equal(final.sessionVersion, grant.sessionVersion + 1);
  assert.equal(await readSession(db, token), null);
  assert.equal(final.mustChangePassword, false);
  assert.equal(final.lastLoginAt, null);
  assert.deepEqual(final.passwordChangedAt, final.updatedAt);
  assert.equal(
    (await authenticate(db, { email, password: replacement }, secret))?.purpose,
    'NORMAL',
  );
}
