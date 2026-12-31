import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { generateSqliteTestClient } from '../../scripts/sqlite-test-client';

vi.mock('node:child_process', { spy: true });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('isolates the SQLite generator from application settings and owns only its run', async () => {
  vi.stubEnv('DATABASE_PROVIDER', 'postgresql');
  vi.stubEnv('DATABASE_PASSWORD', 'unused');
  vi.stubEnv('PGHOST', 'invalid');
  vi.stubEnv('EVIDENCE_ROOT', 'unused');
  vi.stubEnv('DOTENV_CONFIG_PATH', resolve('.env'));
  let root: string;
  {
    using client = await generateSqliteTestClient();
    const options = vi.mocked(spawnSync).mock.calls[0]![2]!;
    root = String(options.cwd);
    expect(dirname(root)).toBe(process.cwd());
    expect(client.clientPath).toBe(join(root, 'src/generated/prisma/client.ts'));
    expect(fs.readFileSync(join(root, 'prisma/schema.prisma'))).toEqual(
      fs.readFileSync('prisma/schema.prisma'),
    );
    expect(fs.existsSync(join(root, 'prisma/test.db'))).toBe(false);
    expect(options.env).toMatchObject({
      DATABASE_PROVIDER: 'sqlite',
      DATABASE_URL: 'file:./prisma/test.db',
      DOTENV_CONFIG_PATH: join(root, 'no-env'),
    });
    for (const key of ['DATABASE_PASSWORD', 'PGHOST', 'EVIDENCE_ROOT'])
      expect(options.env).not.toHaveProperty(key);
    expect(process.env.DATABASE_PROVIDER).toBe('postgresql');
  }
  expect(fs.existsSync(root)).toBe(false);
}, 15000);

it.each([
  ['../src/generated/prisma', '../../src/generated/prisma'],
  ['"sqlite"', '"postgresql"'],
  ['"prisma-client"', '"custom-generator"'],
  ['generator client', 'generator extra { provider = "other" }\ngenerator client'],
])('rejects unsafe schema changes before invoking Prisma (%s)', async (from, to) => {
  const source = fs.readFileSync('prisma/schema.prisma', 'utf8');
  vi.spyOn(fs, 'readFileSync').mockReturnValueOnce(source.replace(from, to));
  await expect(generateSqliteTestClient()).rejects.toThrow('Unexpected SQLite test schema');
  expect(spawnSync).not.toHaveBeenCalled();
});

it('cleans up a failed generation without printing CLI output', async () => {
  vi.mocked(spawnSync).mockReturnValueOnce({
    pid: 1,
    status: 1,
    signal: null,
    output: [],
    stdout: Buffer.alloc(0),
    stderr: Buffer.from('private'),
  });
  await expect(generateSqliteTestClient()).rejects.toThrow(
    /^SQLite test client generation failed \(exit 1\)\.$/,
  );
  const root = String(vi.mocked(spawnSync).mock.calls[0]![2]!.cwd);
  expect(fs.existsSync(root)).toBe(false);
});
