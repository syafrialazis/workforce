import { parseMapConfig } from '@/lib/maps/config';
import { applicationTimeZone } from '@/lib/operational-settings';
import { availableReviewsSchema } from '@/lib/work-orders/validation';
import { fetchAvailable } from '../actions';
import { ReviewerDirectory } from '../_components/reviewer-directory';

export const metadata = { title: 'Available Reviews | Workforce Management' };

export default async function Page() {
  const filters = availableReviewsSchema.parse({});
  return (
    <ReviewerDirectory
      view="available"
      filters={filters}
      initial={await fetchAvailable(filters)}
      mapConfig={parseMapConfig(process.env)}
      zone={applicationTimeZone()}
    />
  );
}
