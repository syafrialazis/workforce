import 'server-only';
import type { NextAuthOptions } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { db } from '@/lib/db';
import { authEnvironment } from './environment';
import { authenticate } from './credentials';
import { lifetime, readSession } from './session';
import type { JWT } from 'next-auth/jwt';

export async function serverSession({ token }: { token: JWT }) {
  const session = await readSession(db, token);
  if (!session) throw new Error('Invalid session');
  return session;
}

const env = authEnvironment.parse(process.env);
export const options: NextAuthOptions = {
  secret: env.NEXTAUTH_SECRET,
  session: { strategy: 'jwt', maxAge: lifetime },
  pages: { signIn: '/login', error: '/login' },
  providers: [
    Credentials({
      credentials: { email: { type: 'email' }, password: { type: 'password' } },
      async authorize(input) {
        try {
          const result = await authenticate(db, input, env.LOGIN_THROTTLE_SECRET);
          console.info(result ? 'Sign-in accepted' : 'Sign-in rejected');
          return result;
        } catch {
          console.warn('Sign-in temporarily unavailable');
          throw new Error('Unavailable');
        }
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      return user
        ? {
            sub: user.id,
            started: Date.now(),
            version: user.sessionVersion,
            purpose: user.purpose,
            credentialExpiry: user.credentialExpiry,
          }
        : token;
    },
    async session({ token }) {
      const { purpose, user, deadline, expires } = await serverSession({ token });
      return { purpose, user, deadline, expires };
    },
    redirect({ url, baseUrl }) {
      return url === '/login' || url === baseUrl + '/login'
        ? baseUrl + '/login'
        : baseUrl + '/dashboard';
    },
  },
  logger: {
    error(code) {
      console.error('Authentication error', code);
    },
    warn(code) {
      console.warn('Authentication warning', code);
    },
  },
};
