'use server';
import { requirePasswordChange } from '@/lib/auth/authorization';
import { changePassword } from '@/lib/auth/change-password';
import { db } from '@/lib/db';

export async function replacePassword(data: FormData) {
  const grant = await requirePasswordChange();
  try {
    return await changePassword(db, grant, data.get('password'), data.get('confirmation'));
  } catch {
    console.error('Password replacement unavailable');
    return 'unavailable' as const;
  }
}
