'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Brand } from '@/components/auth/brand';
import {
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import type { Role } from '@/generated/prisma/client';
import { navigationFor } from '@/lib/navigation';
import { SidebarAccount } from './sidebar-account';

export function AppSidebar({ name, role }: { name: string; role: Role }) {
  const path = usePathname();
  const { setOpenMobile, isMobile } = useSidebar();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="h-(--app-header-height) shrink-0 flex-row items-center justify-between border-b border-sidebar-border px-5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 [&_span]:leading-tight">
        <Brand />
        {isMobile && <SidebarTrigger aria-label="Close sidebar" className="shrink-0" />}
      </SidebarHeader>
      <SidebarContent className="gap-6 pt-5 pb-3 group-data-[collapsible=icon]:gap-1.5">
        {navigationFor(role).map(({ label, items }) => (
          <SidebarGroup key={label} className="px-3 py-0 group-data-[collapsible=icon]:px-0">
            <SidebarGroupLabel className="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase group-data-[collapsible=icon]:hidden">
              {label}
            </SidebarGroupLabel>
            <nav aria-label={label}>
              <SidebarMenu className="gap-1.5">
                {items.map(({ href, title, icon: Icon }) => {
                  const active = path === href || path.startsWith(href + '/');
                  return (
                    <SidebarMenuItem key={href}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        tooltip={title}
                        className="h-11 rounded-lg px-3 font-medium group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! data-[active=true]:font-semibold [&>svg]:size-5"
                      >
                        <Link
                          href={href}
                          aria-label={title}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setOpenMobile(false)}
                        >
                          <Icon aria-hidden />
                          <span className="group-data-[collapsible=icon]:sr-only">{title}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </nav>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarAccount name={name} role={role} />
    </Sidebar>
  );
}
