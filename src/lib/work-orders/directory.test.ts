import { it, vi } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import { checkOrderDirectory } from './test-directory';

vi.mock('server-only', () => ({}));
it('preserves administrator and worker directory behavior across providers', async () => {
  const database = testDatabase();
  try {
    await checkOrderDirectory(database.db);
  } finally {
    await database.close();
  }
});
