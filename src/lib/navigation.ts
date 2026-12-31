import {
  ClipboardCheck,
  ClipboardList,
  LayoutDashboard,
  Users,
  UserRoundCheck,
} from 'lucide-react';
import type { Role } from '@/generated/prisma/client';
import { allowed } from './auth/session';

const dashboard = { href: '/dashboard/operations', title: 'Dashboard', icon: LayoutDashboard };
const available = { href: '/available-work', title: 'Available Work', icon: ClipboardList };
const mine = { href: '/my-work', title: 'My Work', icon: ClipboardCheck };
const availableReviews = {
  href: '/available-reviews',
  title: 'Available Reviews',
  icon: ClipboardList,
};
const myReviews = { href: '/my-reviews', title: 'My Reviews', icon: ClipboardCheck };
const orders = { href: '/work-orders', title: 'Work Orders', icon: ClipboardCheck };
const requests = {
  href: '/assignment-requests',
  title: 'Assignment Requests',
  icon: UserRoundCheck,
};
const users = { href: '/users', title: 'User Management', icon: Users };
const templates = { href: '/templates', title: 'Work Order Templates', icon: ClipboardList };
export function navigationFor(role: Role) {
  if (role === 'WORKER') return [{ label: 'Workspace', items: [available, mine] }];
  if (role === 'REVIEWER') return [{ label: 'Workspace', items: [availableReviews, myReviews] }];
  if (!allowed(role, ['ADMIN'])) return [];
  return [
    { label: 'Workspace', items: [dashboard, orders, requests, templates] },
    { label: 'Administration', items: [users] },
  ];
}
export function breadcrumbs(path: string) {
  if (path === availableReviews.href) return [availableReviews];
  if (path === myReviews.href) return [myReviews];
  if (path === available.href) return [available];
  if (path === mine.href) return [mine];
  if (path === orders.href) return [orders];
  if (path === requests.href) return [requests];
  if (path === templates.href) return [templates];
  if (path.startsWith('/templates/'))
    return [
      templates,
      {
        ...templates,
        href: path,
        title: path === '/templates/new' ? 'Create template' : 'Template details',
      },
    ];
  return [path === users.href ? users : dashboard];
}
