import 'server-only';
import { requireAdministrator } from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { readOverview } from './overview';

export async function overview() {
  await requireAdministrator();
  return readOverview(db, new Date());
}
