import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/authorization';

export default async function Dashboard() {
  const { user } = await requireUser();
  if (user.role === 'WORKER') redirect('/my-work');
  if (user.role === 'REVIEWER') redirect('/my-reviews');
  redirect('/dashboard/operations');
}
