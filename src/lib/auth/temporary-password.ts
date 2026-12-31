import { randomBytes } from 'node:crypto';
import { Prisma, type PrismaClient, type User } from '../../generated/prisma/client.ts';
import { credentialWrite } from './credential-write.ts';
import { hashPassword, withPasswordCapacity } from './password.ts';

// For server-side provisioning. Never persist the returned plaintext.
export async function generateTemporaryPassword() {
  const password = randomBytes(18).toString('base64url');
  const passwordHash = await withPasswordCapacity(() => hashPassword(password));
  return {
    password,
    credentials: {
      passwordHash,
      mustChangePassword: true,
      activationTokenHash: null,
      activationExpiresAt: null,
      temporaryPasswordExpiresAt: new Date(Date.now() + 86400000),
    },
  };
}

// Only call after verifying the supplied password. A null expiry with the flag set
// means consumed. Retain the hash solely to reject reuse during replacement.
export async function consumeTemporaryPassword(
  db: PrismaClient,
  user: Pick<User, 'id' | 'sessionVersion' | 'temporaryPasswordExpiresAt'>,
) {
  const expiry = user.temporaryPasswordExpiresAt?.getTime();
  if (!expiry || expiry <= Date.now()) return null;
  const changed = await credentialWrite(db, user.id, async (tx, postgres, now) => {
    const validExpiry = postgres
      ? Prisma.sql`"temporaryPasswordExpiresAt" > (${now})
          AND EXTRACT(EPOCH FROM "temporaryPasswordExpiresAt") * 1000 = ${expiry}`
      : Prisma.sql`unixepoch("temporaryPasswordExpiresAt", 'subsec') > unixepoch('now', 'subsec')
          AND round(unixepoch("temporaryPasswordExpiresAt", 'subsec') * 1000) = ${expiry}`;
    return tx.$executeRaw`
      UPDATE "User" SET "temporaryPasswordExpiresAt" = NULL, "sessionVersion" = "sessionVersion" + 1
      WHERE id = ${user.id} AND "sessionVersion" = ${user.sessionVersion}
        AND "isActive" = TRUE AND "mustChangePassword" = TRUE
        AND "activationTokenHash" IS NULL AND "activationExpiresAt" IS NULL
        AND ${validExpiry}
    `;
  });
  if (changed !== 1) return null;
  return {
    id: user.id,
    sessionVersion: user.sessionVersion + 1,
    purpose: 'PASSWORD_CHANGE' as const,
    credentialExpiry: expiry,
  };
}
