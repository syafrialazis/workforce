import { parseMapConfig } from '@/lib/maps/config';
import { applicationTimeZone } from '@/lib/operational-settings';
import { listWorkOrders } from '@/lib/work-orders/queries';
import { monthRange } from '@/lib/dashboard/month';
import { adminFilters } from '@/lib/work-orders/admin-directory';
import { WorkOrderTable } from './_components/work-order-table';
import { z } from 'zod';

export const metadata = { title: 'Work Orders | Workforce Management' };

export default async function Page({ searchParams }: PageProps<'/work-orders'>) {
  const order = z.uuid().safeParse((await searchParams).order);
  const filters = adminFilters(await searchParams);
  if (filters.completedMonth)
    filters.completedMonth = monthRange(
      filters.completedMonth,
      new Date(),
      applicationTimeZone(),
    ).month;
  return (
    <WorkOrderTable
      initialOrder={order.data}
      mapConfig={parseMapConfig(process.env)}
      initial={await listWorkOrders(filters)}
      filters={filters}
      zone={applicationTimeZone()}
    />
  );
}
