import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bootstrapAdmin } from '../src/lib/auth/admin.ts';
import { checkCredentialLifecycle } from './test-postgresql-credentials.ts';
import { checkReferenceAllocation } from '../src/lib/work-orders/test-reference.ts';
import { checkUserDirectory } from '../src/lib/users/test-directory.ts';
import { checkTemplateDirectory } from '../src/lib/templates/test-directory.ts';
import { checkOrderDirectory } from '../src/lib/work-orders/test-directory.ts';
import { checkReports } from '../src/lib/dashboard/test-reports.ts';
import {
  checkAdministratorRace,
  checkOrderWrites,
  checkTemplateRace,
} from '../src/lib/test-concurrency.ts';
import { checkSessionRevocation } from '../src/lib/auth/test-session-revocation.ts';
import { checkAdministratorWrites, checkWriteTransactions } from './test-postgresql-writes.ts';
import { authenticate } from '../src/lib/auth/credentials.ts';
import { reserve, throttleKey } from '../src/lib/auth/throttle.ts';
import { verifyPassword } from '../src/lib/auth/password.ts';
import { preparePostgresSchema } from './prisma-postgresql.ts';

// Never inherit a developer connection, service file or dotenv configuration.
for (const key of Object.keys(process.env)) {
  if (/^(PG|DATABASE_|DOTENV_|EVIDENCE_ROOT)/i.test(key)) delete process.env[key];
}
const host = '127.0.0.1';
const port = String(randomInt(49152, 65536));
const admin = 'test_' + randomBytes(10).toString('hex');
const adminPassword = randomBytes(32).toString('hex');
const passwords = {
  [admin]: adminPassword,
  workforce_migration: randomBytes(32).toString('hex'),
  workforce_app: randomBytes(32).toString('hex'),
};

function run(
  command: string,
  args: string[],
  extra: Partial<NodeJS.ProcessEnv> = {},
  input?: string,
) {
  const result = spawnSync(command, args, {
    env: { ...process.env, ...extra },
    input,
    encoding: 'utf8',
    windowsHide: true,
    // On Windows the server can keep pg_ctl's pipes open after startup.
    stdio: command === 'pg_ctl' ? 'ignore' : 'pipe',
  });
  if (result.error) throw result.error;
  // SQL input and database errors may contain generated secrets.
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed (exit ${result.status})`);
  return result.stdout?.trim() ?? '';
}

function sql(role: string, statement: string) {
  return run(
    'psql',
    [
      '-X',
      '-w',
      '-At',
      '-v',
      'ON_ERROR_STOP=1',
      '-h',
      host,
      '-p',
      port,
      '-U',
      role,
      '-d',
      'postgres',
    ],
    { PGPASSWORD: passwords[role] },
    statement,
  );
}

async function testDatabase() {
  assert.match(run('initdb', ['--version']), /PostgreSQL\) 17\./);
  const root = mkdtempSync(join(tmpdir(), 'workforce-pg-'));
  const data = join(root, 'data');
  const pwfile = join(root, 'password');
  console.log('Disposable PostgreSQL cluster:', root);
  try {
    writeFileSync(pwfile, adminPassword, { mode: 0o600 });
    run('initdb', [
      '-D',
      data,
      '-U',
      admin,
      '--auth=scram-sha-256',
      '--encoding=UTF8',
      '--locale=C',
      '--pwfile=' + pwfile,
    ]);
    run('pg_ctl', [
      'start',
      '-D',
      data,
      '-l',
      join(root, 'server.log'),
      '-o',
      `-h ${host} -p ${port}`,
      '-w',
    ]);
    assert.equal(realpathSync(sql(admin, 'SHOW data_directory;')), realpathSync(data));
    assert.match(sql(admin, 'SHOW server_version_num;'), /^17\d{4}$/);
    sql(
      admin,
      `
      CREATE ROLE workforce_migration LOGIN PASSWORD '${passwords.workforce_migration}';
      CREATE ROLE workforce_app LOGIN PASSWORD '${passwords.workforce_app}';
      ALTER ROLE workforce_migration SET search_path = workforce;
      ALTER ROLE workforce_app SET search_path = workforce;
      CREATE SCHEMA workforce AUTHORIZATION workforce_migration;
      GRANT USAGE ON SCHEMA workforce TO workforce_app;
    `,
    );

    const settings = {
      DATABASE_PROVIDER: 'postgresql',
      DATABASE_HOST: host,
      DATABASE_PORT: port,
      DATABASE_NAME: 'postgres',
    };
    const migration = {
      ...settings,
      DATABASE_USERNAME: 'workforce_migration',
      DATABASE_PASSWORD: passwords.workforce_migration,
      DOTENV_CONFIG_PATH: join(root, 'no-env'),
    };
    const cli = 'node_modules/prisma/build/index.js';
    run(process.execPath, [cli, 'migrate', 'deploy'], migration);

    for (const suite of [
      'identity_and_templates',
      'work_order_lifecycle',
      'submissions_and_reviews',
      'runtime_privileges',
    ]) {
      console.log('Checking', suite);
      sql(
        suite === 'runtime_privileges' ? 'workforce_app' : 'workforce_migration',
        `\\i prisma/postgresql/tests/${suite}.sql\n`,
      );
    }

    // Generate beside the project dependencies without replacing the active SQLite client.
    using build = mkdtempDisposableSync(join(process.cwd(), '.pg-test-'));
    const prisma = join(build.path, 'prisma');
    mkdirSync(prisma);
    copyFileSync('prisma/schema.prisma', join(prisma, 'schema.prisma'));
    preparePostgresSchema(prisma);
    run(
      process.execPath,
      [cli, 'generate', '--schema', join(prisma, 'postgresql', 'schema.prisma')],
      migration,
    );
    const lib = join(build.path, 'src', 'lib');
    mkdirSync(lib);
    for (const file of ['env.ts', 'database-client.ts'])
      copyFileSync(join('src/lib', file), join(lib, file));
    const { createDatabaseClient }: typeof import('../src/lib/database-client.ts') = await import(
      pathToFileURL(join(lib, 'database-client.ts')).href
    );
    process.env.DATABASE_PROVIDER = settings.DATABASE_PROVIDER;
    const runtime = {
      ...settings,
      DATABASE_USERNAME: 'workforce_app',
      DATABASE_PASSWORD: passwords.workforce_app,
    };
    // Exercise application modules with the isolated runtime client.
    const { startVitest } = await import('vitest/node');
    const evidenceBackup = join(root, 'evidence');
    async function runTests(files: string[], cases: number, config?: string) {
      const suite = await startVitest(
        files,
        {
          watch: false,
          config,
          silent: false,
          fileParallelism: false,
          provide: {
            disposablePostgres: {
              client: join(lib, 'database-client.ts'),
              runtime,
              evidenceBackup,
            },
          },
        },
        { envDir: false },
      );
      try {
        const modules = suite.state.getTestModules();
        assert.equal(modules.length, files.length);
        for (const module of modules) {
          assert.equal(module.state(), 'passed');
          assert.equal([...module.children.allTests('passed')].length, cases);
        }
      } finally {
        await suite.close();
      }
    }
    console.log('Checking synthetic verification and rollback');
    await runTests(['scripts/synthetic/runner.ts'], 1, 'scripts/synthetic/vitest.config.ts');
    const db = createDatabaseClient(runtime);
    try {
      const input = {
        name: 'Test',
        email: 'first@example.invalid',
        password: randomBytes(24).toString('hex'),
      };
      assert.equal(await db.user.count(), 0);
      assert.equal(await bootstrapAdmin(db, input), true);
      assert.equal(await bootstrapAdmin(db, { ...input, email: 'second@example.invalid' }), false);
      assert.equal(await db.user.count(), 1);
      const user = await db.user.findFirstOrThrow();
      assert.equal(user.role, 'ADMIN');
      assert.ok(await verifyPassword(user.passwordHash, input.password));

      console.log('Checking login throttling and audit fields');
      const secret = randomBytes(32).toString('hex');
      const bucket = throttleKey('race@example.invalid', secret);
      const now = Date.now();
      const attempts = await Promise.all(Array.from({ length: 8 }, () => reserve(db, bucket, now)));
      assert.equal(attempts.filter(Boolean).length, 5);
      assert.equal(await reserve(db, bucket, now + 899999), false);
      assert.equal(await reserve(db, bucket, now + 900000), true);
      const key = throttleKey(input.email, secret);
      assert.equal(await authenticate(db, { ...input, password: 'wrong' }, secret), null);
      assert.equal((await db.loginThrottle.findUniqueOrThrow({ where: { key } })).attempts, 1);
      assert.equal((await db.user.findFirstOrThrow()).lastLoginAt, null);
      const login = await authenticate(db, input, secret);
      assert.deepEqual(login, {
        id: user.id,
        sessionVersion: user.sessionVersion,
        purpose: 'NORMAL',
      });
      const recorded = await db.user.findFirstOrThrow();
      assert.ok(
        recorded.lastLoginAt && Math.abs(Date.now() - recorded.lastLoginAt.getTime()) < 60000,
      );
      assert.deepEqual(recorded.updatedAt, user.updatedAt);
      assert.equal(recorded.updatedBy, user.updatedBy);
      assert.equal(await db.loginThrottle.count({ where: { key } }), 0);
      console.log('Checking activation, temporary passwords and mandatory changes');
      await checkCredentialLifecycle(db, secret);
      console.log('Checking session expiry and revocation');
      await checkSessionRevocation(db);
      console.log('Checking serializable write retries');
      await checkWriteTransactions(db);
      console.log('Checking administrator locks and stale account and template writes');
      await checkAdministratorWrites(db);
      await checkTemplateRace(db, db);
      console.log('Checking monthly reference allocation, rollback and exhaustion');
      process.env.APP_TIME_ZONE = 'Asia/Jakarta';
      await checkReferenceAllocation(db, db);
      console.log('Checking order locks, competing claims and reviewer revocation');
      await checkOrderWrites(db, db);
      console.log('Checking reciprocal administrator deactivation and deadlock recovery');
      await checkAdministratorRace(db, db);
      console.log('Checking user directory ordering, search and snapshot consistency');
      await checkUserDirectory(db, db);
      console.log('Checking template directory filtering, ordering and latest versions');
      await checkTemplateDirectory(db);
      console.log('Checking administrator and worker directories');
      await checkOrderDirectory(db);
      console.log('Checking dashboard capacity and historical throughput');
      process.env.WORKER_RECOMMENDED_ACTIVE_ORDERS = '1';
      process.env.REVIEWER_RECOMMENDED_ACTIVE_ORDERS = '1';
      await checkReports(db);
      const files = [
        'src/lib/auth/privacy.test.ts',
        'src/lib/work-orders/concurrency.test.ts',
        'src/lib/functional-regression.test.ts',
        'src/lib/read-regression.test.ts',
        'src/lib/work-orders/evidence-recovery.test.ts',
      ];
      await runTests(files, 2);
    } finally {
      await db.$disconnect();
    }
    console.log('Checking PostgreSQL archive restore and submitted evidence');
    const archive = join(root, 'backup.dump');
    const connection = ['-w', '-h', host, '-p', port, '-U', admin];
    const credentials = { PGPASSWORD: adminPassword };
    run('pg_dump', [...connection, '-Fc', '-f', archive, 'postgres'], credentials);
    sql(admin, 'CREATE DATABASE restored TEMPLATE template0;');
    run(
      'pg_restore',
      [...connection, '--single-transaction', '-d', 'restored', archive],
      credentials,
    );
    run(process.execPath, [cli, 'migrate', 'status'], { ...migration, DATABASE_NAME: 'restored' });
    const restored = createDatabaseClient({ ...runtime, DATABASE_NAME: 'restored' });
    try {
      assert.ok(existsSync(join(evidenceBackup, '.wfm-evidence')));
      const ids = readdirSync(evidenceBackup).filter((name) => name !== '.wfm-evidence');
      assert.equal(ids.length, 1);
      const file = await restored.workOrderEvidence.findFirstOrThrow({
        where: { id: ids[0]!, submitted: { some: {} } },
      });
      const bytes = readFileSync(join(evidenceBackup, file.id));
      assert.equal(bytes.length, file.sizeBytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    } finally {
      await restored.$disconnect();
    }
  } finally {
    if (existsSync(join(data, 'postmaster.pid')))
      run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w']);
    assert.equal(existsSync(join(data, 'postmaster.pid')), false);
    rmSync(root, { recursive: true, force: true });
  }
}

await testDatabase();
console.log('PostgreSQL integration checks passed.');
