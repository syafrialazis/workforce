import { useEffect, useState } from 'react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { UserAvatar } from '@/components/user-avatar';
import { formatDate } from '@/lib/date';
import { roleLabels, workloadLabels } from '@/lib/users/validation';
import type { Details } from '@/lib/users/queries';
import { fetchDetails } from '../actions';

export function UserDetailsSheet({
  id,
  zone,
  close,
}: {
  id: string;
  zone: string;
  close: () => void;
}) {
  const [user, setUser] = useState<Details | null>();
  useEffect(() => {
    let current = true;
    fetchDetails(id).then(
      (value) => {
        if (current) setUser(value);
      },
      () => {
        if (current) setUser(null);
      },
    );
    return () => {
      current = false;
    };
  }, [id]);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent className="w-full gap-0 sm:max-w-[480px]">
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl">User details</SheetTitle>
          <SheetDescription>Account information and recent activity</SheetDescription>
        </SheetHeader>
        {user ? (
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <div className="flex items-center gap-3">
              <UserAvatar name={user.name} className="size-12" />
              <div className="min-w-0 break-words">
                <p className="font-semibold">{user.name}</p>
                <p className="text-sm text-slate-600">{user.email}</p>
              </div>
            </div>
            <dl className="mt-5 divide-y text-sm">
              {[
                ['Role', roleLabels[user.role]],
                ...(user.role !== 'ADMIN' && user.workload
                  ? [
                      [workloadLabels[user.role], String(user.workload.active)],
                      ['Recommended workload', String(user.workload.recommended)],
                    ]
                  : []),
                ['Account status', user.isActive ? 'Active' : 'Inactive'],
                ['Password status', user.credentialStatus],
                [
                  'Password last changed',
                  user.passwordChangedAt
                    ? formatDate(user.passwordChangedAt, zone)
                    : 'Not recorded',
                ],
                ...(user.activationExpiresAt
                  ? [['Invitation expires', formatDate(user.activationExpiresAt, zone)]]
                  : []),
                ...(user.temporaryPasswordExpiresAt
                  ? [['Temporary expiry', formatDate(user.temporaryPasswordExpiresAt, zone)]]
                  : []),
                [
                  'Last successful login',
                  user.lastLoginAt ? formatDate(user.lastLoginAt, zone) : 'No login recorded',
                ],
                ['Created', formatDate(user.createdAt, zone)],
                ['Created by', user.creator?.name ?? 'Not recorded'],
                ['Last modified', formatDate(user.updatedAt, zone)],
                ['Modified by', user.updater?.name ?? 'Not recorded'],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-4">
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="min-w-0 text-right font-medium break-words">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <p className="px-6 py-5" role="status">
            {user === undefined
              ? 'Loading details…'
              : 'Account unavailable. Close this panel and refresh the list.'}
          </p>
        )}
      </SheetContent>
    </Sheet>
  );
}
