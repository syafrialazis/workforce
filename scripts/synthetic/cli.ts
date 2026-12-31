import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { localDay } from './plan.ts';
import { requireSqliteSettings } from './safety.ts';

requireSqliteSettings();

const { values } = parseArgs({
  args: process.argv.slice(3),
  options: {
    profile: { type: 'string' },
    date: { type: 'string' },
    seed: { type: 'string' },
    'allow-development-db': { type: 'boolean' },
    'dry-run': { type: 'boolean' },
  },
});
const mode = z.enum(['seed', 'verify']).parse(process.argv[2]);
const profile = z.enum(['verification', 'demonstration', 'performance']).parse(values.profile);
const fixed = profile === 'verification';
const today = localDay(Date.now());
const date = z.iso.date().parse(values.date ?? (fixed ? '2026-12-23' : today));
const seed = z
  .string()
  .regex(/^\d{1,10}$/)
  .transform(Number)
  .pipe(z.int().max(4294967295))
  .parse(values.seed ?? '42');
if (
  process.env.NODE_ENV === 'production' ||
  process.platform !== 'win32' ||
  date > today ||
  date < '2001-01-01' ||
  (fixed && (date !== '2026-12-23' || seed !== 42))
)
  throw Error('Unsupported environment, date or seed');
if ((profile === 'demonstration') !== !!values['allow-development-db'])
  throw Error('Only demonstration requires --allow-development-db');
if (mode === 'verify' && (values['dry-run'] || values.date || values.seed))
  throw Error('Verification uses the saved run settings');
const result = spawnSync(
  process.execPath,
  [
    'node_modules/vitest/vitest.mjs',
    'run',
    '--config',
    'scripts/synthetic/vitest.config.ts',
    '--reporter=verbose',
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      SMTP_ENABLED: 'false',
      SYNTHETIC_COMMAND: JSON.stringify({
        mode,
        profile,
        date,
        seed,
        approved: !!values['allow-development-db'],
        dry: !!values['dry-run'],
      }),
    },
  },
);
process.exitCode = result.status ?? 1;
