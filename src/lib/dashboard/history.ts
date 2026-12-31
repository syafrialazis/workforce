import 'server-only';
import { requireAdministrator } from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { applicationTimeZone } from '@/lib/operational-settings';
import { readHistoricalReport } from './historical-report';
import { monthRange } from './month';

export async function historicalPerformance(input: unknown) {
  await requireAdministrator();
  const zone = applicationTimeZone();
  const now = new Date();
  const range = monthRange(input, now, zone);
  try {
    return await readHistoricalReport(db, range, now, zone);
  } catch (error) {
    console.error(
      'Historical performance unavailable',
      error instanceof Error ? error.name : 'Unknown',
    );
    return null;
  }
}
