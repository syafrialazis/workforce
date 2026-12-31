import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import password from '@inquirer/password';
import { createDatabaseClient } from '../src/lib/database-client.ts';
import { bootstrapAdmin } from '../src/lib/auth/admin.ts';
import { administrator } from '../src/lib/auth/validation.ts';

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error();
  const db = createDatabaseClient(process.env);
  try {
    if (await db.user.count({ where: { role: 'ADMIN' } })) {
      console.error('Administrator already exists.');
      process.exitCode = 1;
      return;
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let name, email;
    try {
      name = await rl.question('Name: ');
      email = await rl.question('Email: ');
    } finally {
      rl.close();
    }
    const secret = await password({ message: 'Password (15–128 characters):' });
    const confirmation = await password({ message: 'Confirm password:' });
    const parsed = administrator.safeParse({ email, name, password: secret });
    if (!parsed.success || secret !== confirmation) {
      console.error('Check the name, email, password policy and confirmation.');
      process.exitCode = 1;
      return;
    }
    if (!(await bootstrapAdmin(db, parsed.data))) throw new Error();
    console.log('Initial administrator created.');
  } finally {
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error(
    'Provisioning failed. Use an interactive terminal and check database setup and account uniqueness.',
  );
  process.exitCode = 1;
});
