import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/users/import/preview/route';
import { testDatabase } from '@/lib/test-database';
import { getCurrentUser, requireAdministrator } from '@/lib/auth/authorization';
import { storedArchive, unpack } from './archive';
import { previewUsers } from './preview';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/authorization', () => ({
  getCurrentUser: vi.fn(async () => ({ role: 'ADMIN' })),
  requireAdministrator: vi.fn(),
}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
const { db, close } = testDatabase();
afterAll(close);
const origin = 'https://example.org';
beforeEach(() => {
  vi.stubEnv('NEXTAUTH_URL', origin);
  vi.stubEnv('NEXTAUTH_SECRET', '1'.repeat(64));
  vi.stubEnv('LOGIN_THROTTLE_SECRET', '2'.repeat(64));
  vi.stubEnv('USER_EMAIL_DOMAIN', '@example.org');
});
afterEach(() => vi.unstubAllEnvs());
const row = {
  rowNumber: 2,
  name: ' Ada ',
  email: ' ADA@example.org ',
  role: ' admin ',
  issues: [],
};

it('reserves a normalized email only for the first valid row', async () => {
  const results = await previewUsers([
    { ...row, issues: ['Formula'] },
    { ...row, rowNumber: 3, role: 'Administrator' },
    { ...row, rowNumber: 5 },
    { ...row, rowNumber: 9, email: 'ada@example.org', role: 'worker' },
  ]);
  expect(results.map((r) => r.issues.length)).toEqual([1, 1, 0, 1]);
  expect(results[2]).toMatchObject({ name: 'Ada', email: 'ada@example.org', role: 'ADMIN' });
  expect(results[3]?.issues).toEqual(['Duplicate email from row 5.']);
});
it('applies the creation policy and bounds invalid display values', async () => {
  const [invalid, other] = await previewUsers([
    { ...row, name: ' '.repeat(5), email: 'a@sub.example.org', role: 'revıewer' },
    { ...row, rowNumber: 3, name: 'a'.repeat(121), email: 'bad' },
  ]);
  expect(invalid?.issues).toHaveLength(3);
  expect(other?.issues).toHaveLength(2);
  expect(other?.name).toHaveLength(120);
  vi.stubEnv('USER_EMAIL_DOMAIN', '');
  expect((await previewUsers([{ ...row, email: 'a@other.org' }]))[0]?.issues).toEqual([]);
});
it('rejects existing active and inactive accounts without changing either', async () => {
  const users = [true, false].map((isActive) => ({
    email: String(isActive) + '@example.org',
    name: 'Existing',
    passwordHash: 'private',
    isActive,
    role: 'WORKER' as const,
  }));
  await db.user.createMany({ data: users });
  const before = await db.user.findMany();
  const results = await previewUsers(
    users.map(({ email }, i) => ({ ...row, email, rowNumber: i + 2 })),
  );
  expect(results.map((result) => result.issues)).toEqual([
    ['Duplicate email'],
    ['Duplicate email'],
  ]);
  expect(JSON.stringify(results)).not.toContain('private');
  expect(await db.user.findMany()).toEqual(before);
});
function request(
  bytes: Uint8Array,
  source = origin,
  type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
) {
  return POST(
    new Request(origin + '/api/users/import/preview', {
      method: 'POST',
      headers: { origin: source, 'Content-Type': type },
      body: new Uint8Array(bytes),
    }),
  );
}
it('checks authorization before processing uploads and querying accounts', async () => {
  vi.mocked(requireAdministrator).mockRejectedValueOnce(new Error('denied'));
  await expect(previewUsers([row])).rejects.toThrow('denied');
  const empty = new Uint8Array();
  expect((await request(empty, 'https://other.org')).status).toBe(403);
  vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
  expect((await request(empty)).status).toBe(401);
  vi.mocked(getCurrentUser).mockResolvedValueOnce({
    id: 'w',
    role: 'WORKER',
    name: 'Worker',
    email: 'w@example.org',
  });
  expect((await request(empty)).status).toBe(403);
  expect((await request(empty, origin, 'text/plain')).status).toBe(415);
  expect((await request(new Uint8Array(1024 * 1024 + 1))).status).toBe(413);
  expect((await request(empty)).status).toBe(400);
});
it('previews a real workbook without creating users or caching results', async () => {
  const parts = await unpack(readFileSync('src/lib/users/import/workforce-user-import.xlsx'));
  const path = 'xl/worksheets/sheet1.xml';
  const xml = parts
    .get(path)!
    .toString()
    .replace(
      '</sheetData>',
      '<row r="8"><c r="A8" t="inlineStr"><is><t>Ada</t></is></c><c r="B8" t="inlineStr"><is><t>ada@example.org</t></is></c><c r="C8" t="inlineStr"><is><t>reviewer</t></is></c></row></sheetData>',
    );
  parts.set(path, Buffer.from(xml));
  const before = await db.user.count();
  const response = await request(storedArchive(parts));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({
    rows: [{ rowNumber: 8, name: 'Ada', email: 'ada@example.org', role: 'REVIEWER', issues: [] }],
  });
  expect(await db.user.count()).toBe(before);
});
