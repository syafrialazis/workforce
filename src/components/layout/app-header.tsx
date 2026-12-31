'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Separator } from '@/components/ui/separator';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { breadcrumbs } from '@/lib/navigation';

export function AppHeader() {
  const items = breadcrumbs(usePathname());
  const { isMobile, open, openMobile } = useSidebar();
  return (
    <header className="flex h-(--app-header-height) shrink-0 items-center gap-3 border-b border-sidebar-border bg-white px-4 sm:gap-5 sm:px-7">
      <SidebarTrigger
        aria-expanded={isMobile ? openMobile : open}
        className="size-10 shrink-0 [&>svg]:size-5"
      />
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
      <Breadcrumb>
        <BreadcrumbList className="text-slate-500">
          {items.length > 1 && items[0] && (
            <>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href={items[0].href}>{items[0].title}</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
            </>
          )}
          <BreadcrumbItem>
            <BreadcrumbPage className="font-medium text-slate-800">
              {items.at(-1)?.title}
            </BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    </header>
  );
}
