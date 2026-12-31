import { parseMapConfig } from '@/lib/maps/config';
import { applicationTimeZone } from '@/lib/operational-settings';
import { fetchMine } from '../actions';
import { myWorkSchema } from '@/lib/work-orders/validation';
import { WorkerDirectory } from '../_components/worker-directory';

export const metadata = { title: 'My Work | Workforce Management' };
export default async function Page() {
  const filters = myWorkSchema.parse({});
  return (
    <WorkerDirectory
      view="mine"
      filters={filters}
      initial={await fetchMine(filters)}
      mapConfig={parseMapConfig(process.env)}
      zone={applicationTimeZone()}
    />
  );
}
