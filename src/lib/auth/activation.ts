import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.ts';
import { credentialWrite } from './credential-write.ts';
import { hashPassword, withPasswordCapacity } from './password.ts';
import { reserve, throttleKey } from './throttle.ts';
import { permanentPassword } from './validation.ts';

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export async function generateActivation() {
  const token = randomBytes(32).toString('base64url');
  // Replace any previous password. The independent random placeholder is never issued.
  const passwordHash = await withPasswordCapacity(() =>
    hashPassword(randomBytes(32).toString('hex')),
  );
  return {
    token,
    credentials: {
      passwordHash,
      mustChangePassword: true,
      temporaryPasswordExpiresAt: null,
      activationTokenHash: digest(token),
      activationExpiresAt: new Date(Date.now() + 86400000),
    },
  };
}

async function lookup(db: PrismaClient, token: unknown) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const hash = digest(token);
  const user = await db.user.findUnique({
    where: {
      activationTokenHash: hash,
      activationExpiresAt: { gt: new Date() },
      isActive: true,
      mustChangePassword: true,
      temporaryPasswordExpiresAt: null,
    },
    select: { id: true, email: true, sessionVersion: true, activationExpiresAt: true },
  });
  if (!user?.activationExpiresAt || user.activationExpiresAt.getTime() <= Date.now()) return null;
  return { ...user, hash };
}

// Opening a link never grants a session or consumes the credential.
export async function validateActivation(db: PrismaClient, token: unknown, secret: string) {
  const user = await lookup(db, token);
  if (!user) return 'invalid';
  const key = throttleKey('activation:validate:' + user.hash, secret);
  return (await reserve(db, key, Date.now(), 20)) ? 'valid' : 'limited';
}

export async function completeActivation(
  db: PrismaClient,
  token: unknown,
  password: unknown,
  confirmation: unknown,
  secret: string,
) {
  const user = await lookup(db, token);
  if (!user) return 'invalid';
  const key = throttleKey('activation:complete:' + user.hash, secret);
  if (!(await reserve(db, key))) return 'limited';
  const parsed = permanentPassword.safeParse(password);
  if (!parsed.success) return 'policy';
  if (parsed.data !== confirmation) return 'mismatch';
  const hash = await withPasswordCapacity(() => hashPassword(parsed.data));
  return credentialWrite(db, user.id, async (tx, postgres, now) => {
    const unexpired = postgres
      ? Prisma.sql`"activationExpiresAt" > (${now})`
      : Prisma.sql`unixepoch("activationExpiresAt",'subsec') > unixepoch('now','subsec')`;
    // Recheck eligibility and the database clock after hashing. The password trigger revokes sessions.
    const changed = await tx.$executeRaw`
      UPDATE "User" SET "passwordHash"=${hash}, "mustChangePassword"=FALSE,
        "activationTokenHash"=NULL, "activationExpiresAt"=NULL,
        "passwordChangedAt"=${now}, "updatedAt"=${now}, "updatedBy"=${user.id}
      WHERE id=${user.id} AND email=${user.email} AND "sessionVersion"=${user.sessionVersion}
        AND "activationTokenHash"=${user.hash} AND "isActive" = TRUE AND "mustChangePassword" = TRUE
        AND "temporaryPasswordExpiresAt" IS NULL AND ${unexpired}
    `;
    if (changed !== 1) return 'invalid';
    await tx.loginThrottle.deleteMany({ where: { key: throttleKey(user.email, secret) } });
    return 'changed';
  });
}
