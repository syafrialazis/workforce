import { requireRole } from '@/lib/auth/authorization';
import { emailConfig } from '@/lib/email/smtp';
import { applicationTimeZone, configuredEmailDomain } from '@/lib/operational-settings';
import { listUsers, userSummary } from '@/lib/users/queries';
import { fromUrl, type Filters } from '@/lib/users/validation';
import { Suspense } from 'react';
import LoadingUsers from './_components/loading-users';
import { UserSummary } from './_components/user-summary';
import { UserTable } from './_components/user-table';
export const metadata = { title: 'User Management | Workforce Management' };
export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole(['ADMIN']);
  const filters = fromUrl(await searchParams);
  return (
    <>
      <Suspense fallback={<LoadingUsers />}>
        <Directory filters={filters} />
      </Suspense>
    </>
  );
}

async function Directory({ filters }: { filters: Filters }) {
  const [summary, list] = await Promise.all([userSummary(), listUsers(filters)]);
  return (
    <>
      <UserTable
        smtp={emailConfig().status}
        domain={configuredEmailDomain()}
        initial={list}
        filters={{ ...filters, page: list.page }}
        zone={applicationTimeZone()}
      >
        <UserSummary summary={summary} />
      </UserTable>
    </>
  );
}
