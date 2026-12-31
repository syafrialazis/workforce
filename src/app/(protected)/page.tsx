import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/authorization';

export default async function ProtectedIndex() {
  await requireUser();
  redirect('/dashboard');
}
