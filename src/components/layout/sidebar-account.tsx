import { signOut } from 'next-auth/react';
import { LogOut } from 'lucide-react';
import type { Role } from '@/generated/prisma/client';
import { Button } from '@/components/ui/button';
import { SidebarFooter } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { UserAvatar } from '@/components/user-avatar';
import { roleLabels as labels } from '@/lib/users/validation';
export function SidebarAccount({ name, role }: { name: string; role: Role }) {
  return (
    <SidebarFooter className="flex-row items-center gap-3 border-t border-sidebar-border p-4 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-0">
      <div
        className="flex min-w-0 flex-1 items-center gap-3 group-data-[collapsible=icon]:flex-none"
        title={name + ' · ' + labels[role]}
      >
        <UserAvatar name={name} />
        <div className="min-w-0 group-data-[collapsible=icon]:sr-only">
          <p className="truncate text-sm font-semibold text-slate-900">{name}</p>
          <p className="text-xs text-slate-500">{labels[role]}</p>
        </div>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon"
            aria-label="Sign out"
            className="size-10 shrink-0 group-data-[collapsible=icon]:size-11 rounded-lg bg-blue-50 text-primary shadow-none hover:bg-blue-100"
            onClick={() => signOut({ callbackUrl: '/login' })}
          >
            <LogOut className="size-5" aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent sideOffset={6}>Sign out</TooltipContent>
      </Tooltip>
    </SidebarFooter>
  );
}
