import { fromUrl } from '@/lib/work-orders/request-directory';
import { applicationTimeZone } from '@/lib/operational-settings';
import {
  selectedRequest,
  listAssignmentRequests,
} from '@/lib/work-orders/assignment-request-queries';
import { RequestDirectory } from './request-directory';

export const metadata = { title: 'Assignment Requests | Workforce Management' };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = fromUrl(params);
  const selected = params.request === undefined ? undefined : await selectedRequest(params.request);
  const initial = await listAssignmentRequests(filters);
  return (
    <RequestDirectory
      initial={initial}
      initialRequest={selected}
      initialFilters={{ ...filters, page: initial.page }}
      zone={applicationTimeZone()}
    />
  );
}
