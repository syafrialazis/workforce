import { it, vi } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import { checkReports } from './test-reports';

vi.mock('server-only', () => ({}));

it('reports workload changes and local month boundaries across providers', async () => {
  const database = testDatabase();
  try {
    vi.stubEnv('APP_TIME_ZONE', 'Asia/Jakarta');
    vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
    vi.stubEnv('REVIEWER_RECOMMENDED_ACTIVE_ORDERS', '1');
    await checkReports(database.db);
  } finally {
    vi.unstubAllEnvs();
    await database.close();
  }
});
