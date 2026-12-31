import type { PrismaClient } from '../../generated/prisma/client.ts';
import { administrator } from './validation.ts';
import { hashPassword } from './password.ts';
export async function bootstrapAdmin(db: PrismaClient, input: unknown) {
  const { name, email, password } = administrator.parse(input);
  const passwordHash = await hashPassword(password);
  // Concurrent bootstrap attempts must not both observe an empty administrator set and commit.
  return db.$transaction(
    async (tx) => {
      if (await tx.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })) return false;
      await tx.user.create({
        data: { email, name, passwordHash, role: 'ADMIN', passwordChangedAt: new Date() },
        select: { id: true },
      });
      return true;
    },
    { isolationLevel: 'Serializable' },
  );
}
