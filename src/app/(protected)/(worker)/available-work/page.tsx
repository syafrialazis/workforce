import { parseMapConfig } from '@/lib/maps/config';
import { applicationTimeZone } from '@/lib/operational-settings';
import { fetchAvailable } from '../actions';
import { availableWorkSchema } from '@/lib/work-orders/validation';
import { WorkerDirectory } from '../_components/worker-directory';

export const metadata = { title: 'Available Work | Workforce Management' };
export default async function Page() {
  const filters = availableWorkSchema.parse({});
  return (
    <WorkerDirectory
      view="available"
      filters={filters}
      initial={await fetchAvailable(filters)}
      mapConfig={parseMapConfig(process.env)}
      zone={applicationTimeZone()}
    />
  );
}
