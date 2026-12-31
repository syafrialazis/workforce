import { Prisma, type PrismaClient } from '../../generated/prisma/client.ts';
import { reserve, throttleKey } from './throttle.ts';
import { verifyPassword, withPasswordCapacity } from './password.ts';
import { consumeTemporaryPassword } from './temporary-password.ts';
import { credentials } from './validation.ts';

export async function authenticate(db: PrismaClient, input: unknown, secret: string) {
  const parsed = credentials.safeParse(input);
  if (!parsed.success) return null;
  return withPasswordCapacity(async () => {
    const { email, password } = parsed.data;
    const key = throttleKey(email, secret);
    if (!(await reserve(db, key))) throw new Error('Throttled');
    const user = await db.user.findFirst({
      where: { email, activationTokenHash: null, activationExpiresAt: null },
      select: {
        id: true,
        passwordHash: true,
        isActive: true,
        sessionVersion: true,
        mustChangePassword: true,
        temporaryPasswordExpiresAt: true,
      },
    });
    const matches = await verifyPassword(user?.passwordHash, password);
    if (!matches || !user?.isActive) return null;
    if (user.mustChangePassword) {
      const grant = await consumeTemporaryPassword(db, user);
      if (grant) await db.loginThrottle.deleteMany({ where: { key } });
      return grant;
    }
    if (user.temporaryPasswordExpiresAt !== null) return null;
    // Login activity must not change Prisma's @updatedAt or the administrative actor.
    const timestamp =
      process.env.DATABASE_PROVIDER === 'postgresql'
        ? Prisma.sql`clock_timestamp() AT TIME ZONE 'UTC'`
        : Prisma.sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
    const recorded = await db.$executeRaw`
      UPDATE "User" SET "lastLoginAt" = ${timestamp}
      WHERE id = ${user.id} AND email = ${email} AND "isActive" = TRUE
        AND "activationTokenHash" IS NULL AND "activationExpiresAt" IS NULL
        AND "sessionVersion" = ${user.sessionVersion} AND "mustChangePassword" = FALSE
        AND "temporaryPasswordExpiresAt" IS NULL
    `;
    if (recorded !== 1) return null;
    await db.loginThrottle.deleteMany({ where: { key } });
    return { id: user.id, sessionVersion: user.sessionVersion, purpose: 'NORMAL' as const };
  });
}
