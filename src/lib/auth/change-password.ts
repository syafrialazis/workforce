import { Prisma, type PrismaClient } from '../../generated/prisma/client.ts';
import { credentialWrite } from './credential-write.ts';
import { permanentPassword } from './validation.ts';
import { hashPassword, verifyPassword, withPasswordCapacity } from './password.ts';

type Grant = { id: string; version: number; deadline: number; purpose: 'PASSWORD_CHANGE' };
export async function changePassword(
  db: PrismaClient,
  grant: Grant,
  password: unknown,
  confirmation: unknown,
) {
  const parsed = permanentPassword.safeParse(password);
  if (!parsed.success) return 'policy';
  if (parsed.data !== confirmation) return 'mismatch';
  const { id, version, deadline } = grant;
  if (grant.purpose !== 'PASSWORD_CHANGE' || Date.now() >= deadline) return 'expired';
  return withPasswordCapacity(async () => {
    const user = await db.user.findFirst({
      where: {
        id,
        sessionVersion: version,
        isActive: true,
        mustChangePassword: true,
        temporaryPasswordExpiresAt: null,
        activationTokenHash: null,
        activationExpiresAt: null,
      },
      select: { passwordHash: true },
    });
    if (!user) return 'expired';
    if (await verifyPassword(user.passwordHash, parsed.data)) return 'reuse';
    const hash = await hashPassword(parsed.data);
    // Check time and account state at the write itself. The existing hash trigger
    // revokes the grant atomically, even if another request verified it earlier.
    const changed = await credentialWrite(db, id, async (tx, postgres, now) => {
      const milliseconds = postgres
        ? Prisma.sql`EXTRACT(EPOCH FROM (${now})) * 1000`
        : Prisma.sql`unixepoch('now','subsec') * 1000`;
      return tx.$executeRaw`
        UPDATE "User" SET "passwordHash" = ${hash}, "mustChangePassword" = FALSE,
          "passwordChangedAt" = ${now}, "updatedAt" = ${now}, "updatedBy" = ${id}
        WHERE id = ${id} AND "sessionVersion" = ${version} AND "isActive" = TRUE
          AND "mustChangePassword" = TRUE AND "temporaryPasswordExpiresAt" IS NULL
          AND "activationTokenHash" IS NULL AND "activationExpiresAt" IS NULL
          AND ${milliseconds} < ${deadline}
      `;
    });
    return changed === 1 ? 'changed' : 'expired';
  });
}
