import { argon2id, hash, verify } from 'argon2';
import { randomBytes } from 'node:crypto';

let running = 0;
export async function withPasswordCapacity<T>(work: () => Promise<T>) {
  if (running >= 2) throw new Error('Busy');
  running++;
  try {
    return await work();
  } finally {
    running--;
  }
}

export function hashPassword(password: string) {
  return hash(password, {
    type: argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
    hashLength: 32,
  });
}
let dummy: Promise<string> | undefined;
export async function verifyPassword(encoded: string | undefined, password: string) {
  const target = encoded ?? (await (dummy ??= hashPassword(randomBytes(32).toString('hex'))));
  const matches = await verify(target, password);
  return Boolean(encoded) && matches;
}
