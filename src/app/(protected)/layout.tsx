import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { requireUser } from '@/lib/auth/authorization';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { SessionControls } from '@/components/auth/session-controls';
import { AppSidebar } from '@/components/layout/app-sidebar';
import { AppHeader } from '@/components/layout/app-header';
import { Toaster } from 'sonner';

export default async function ProtectedLayout({ children }: { children: ReactNode }) {
  const { user, remainingMs } = await requireUser();
  const expanded = (await cookies()).get('sidebar_state')?.value !== 'false';
  return (
    <SidebarProvider defaultOpen={expanded}>
      <SessionControls remainingMs={remainingMs} />
      <Toaster position="top-right" theme="light" closeButton duration={4000} visibleToasts={3} />
      <AppSidebar name={user.name} role={user.role} />
      <SidebarInset className="min-w-0 bg-[#f7f9fc] text-slate-900">
        <AppHeader />
        <div className="p-5 sm:p-8 lg:p-10">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
