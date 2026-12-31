import { parseMapConfig } from '@/lib/maps/config';
import { applicationTimeZone } from '@/lib/operational-settings';
import { myReviewsSchema } from '@/lib/work-orders/validation';
import { fetchMine } from '../actions';
import { ReviewerDirectory } from '../_components/reviewer-directory';

export const metadata = { title: 'My Reviews | Workforce Management' };

export default async function Page() {
  const filters = myReviewsSchema.parse({});
  return (
    <ReviewerDirectory
      view="mine"
      filters={filters}
      initial={await fetchMine(filters)}
      mapConfig={parseMapConfig(process.env)}
      zone={applicationTimeZone()}
    />
  );
}
