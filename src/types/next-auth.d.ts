import type { Role } from '@/generated/prisma/client';
declare module 'next-auth' {
  interface User {
    sessionVersion: number;
    purpose: 'NORMAL' | 'PASSWORD_CHANGE';
    credentialExpiry?: number;
  }
  interface Session {
    user?: { id: string; name: string; email: string; role: Role };
    purpose: 'NORMAL' | 'PASSWORD_CHANGE';
    deadline: number;
  }
}
