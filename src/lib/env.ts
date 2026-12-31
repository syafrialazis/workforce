import { z } from 'zod';
import path from 'node:path';
import { lstatSync, realpathSync } from 'node:fs';

const relativeDatabase = /^file:\.\/prisma\/[\w-]+\.db$/;

// The adapter strips "file:" and opens the remainder as a literal path.
// Accept only unambiguous native paths shared by Prisma CLI and the adapter.
export function isAbsoluteDatabaseUrl(value: string, windows: boolean) {
  const prefix = windows ? /^file:[A-Za-z]:\// : /^file:\//;
  if (!prefix.test(value)) return false;
  const parts = value.replace(prefix, '').split('/');
  const filename = parts.at(-1)!;
  return (
    /^[\w-]+\.db$/.test(filename) &&
    parts.every(
      (part) =>
        !!part &&
        !/[\\:%?#\p{Cc}]/u.test(part) &&
        !/[. ]$/.test(part) &&
        !(
          windows &&
          (/[<>"|*]/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))
        ),
    )
  );
}

function outsideApplication(target: string) {
  const relative = path.relative(process.cwd(), target);
  return path.isAbsolute(relative) || relative.startsWith('..' + path.sep);
}

const common = z.object({
  EVIDENCE_ROOT: z
    .string()
    .trim()
    .refine((value) => {
      if (!path.isAbsolute(value) || value.includes('\0')) return false;
      const root = path.parse(value).root;
      if (process.platform === 'win32' && (root.length === 1 || /^[/\\]{2}[?.][/\\]/.test(value)))
        return false;
      const target = path.resolve(value);
      return target !== path.parse(target).root && outsideApplication(target);
    }, 'Use an absolute private evidence directory outside the application')
    .optional(),
});

const sqlite = common.extend({
  DATABASE_PROVIDER: z.literal('sqlite').optional(),
  DATABASE_NAME: z.never().optional(),
  DATABASE_HOST: z.never().optional(),
  DATABASE_PORT: z.never().optional(),
  DATABASE_USERNAME: z.never().optional(),
  DATABASE_PASSWORD: z.never().optional(),
  DATABASE_URL: z
    .string()
    .refine(
      (url) =>
        relativeDatabase.test(url) ||
        (isAbsoluteDatabaseUrl(url, process.platform === 'win32') &&
          outsideApplication(url.slice(5))),
      'Use file:./prisma/<name>.db or a private absolute SQLite path outside the application',
    ),
});

const identifier = z
  .string()
  .max(63)
  .regex(/^[a-zA-Z_][a-zA-Z0-9_-]*$/);
const postgresql = common.extend({
  DATABASE_PROVIDER: z.literal('postgresql'),
  DATABASE_URL: z.never().optional(),
  DATABASE_NAME: identifier,
  DATABASE_HOST: z.union([
    z.hostname().refine((host) => !/^[\d.]+$/.test(host)),
    z.ipv4(),
    z.ipv6(),
  ]),
  DATABASE_PORT: z
    .string()
    .regex(/^[0-9]+$/)
    .transform(Number)
    .pipe(z.int().min(1).max(65535))
    .optional(),
  DATABASE_USERNAME: identifier,
  DATABASE_PASSWORD: z
    .string()
    .min(1)
    .refine((value) => !value.includes('\0')),
});

const environment = z.discriminatedUnion('DATABASE_PROVIDER', [sqlite, postgresql]);

export function parseEnv(input: unknown) {
  return environment.parse(input);
}

export function postgresOptions(env: z.infer<typeof postgresql>) {
  const host = env.DATABASE_HOST;
  const local = ['localhost', '127.0.0.1', '::1'].includes(host.toLowerCase());
  return {
    host,
    port: env.DATABASE_PORT ?? 5432,
    database: env.DATABASE_NAME,
    user: env.DATABASE_USERNAME,
    password: env.DATABASE_PASSWORD,
    ssl: local ? false : { rejectUnauthorized: true },
  };
}

// Check the filesystem only when opening/configuring SQLite, never on evidence reads.
export function databaseUrl(input: unknown) {
  const env = parseEnv(input);
  if (env.DATABASE_PROVIDER === 'postgresql') throw new Error('DATABASE_URL is for SQLite only.');
  const url = env.DATABASE_URL;
  if (relativeDatabase.test(url)) return url;
  const file = url.slice(5);
  const parent = path.dirname(file);
  try {
    const existing = lstatSync(file, { throwIfNoEntry: false });
    if (
      lstatSync(parent).isDirectory() &&
      path.relative(parent, realpathSync.native(parent)) === '' &&
      (!existing || (existing.isFile() && existing.nlink === 1))
    )
      return url;
  } catch {
    // Filesystem errors may contain a private path.
  }
  throw new Error(
    'Check DATABASE_URL. Use an existing local directory and a regular file without links.',
  );
}
