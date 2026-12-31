import { z } from 'zod';
const secret = z.string().regex(/^[a-f0-9]{64}$/);
export const authEnvironment = z
  .object({
    NEXTAUTH_URL: z.url().refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        url.origin === value &&
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
      );
    }),
    NEXTAUTH_SECRET: secret,
    LOGIN_THROTTLE_SECRET: secret,
  })
  .refine((env) => env.NEXTAUTH_SECRET !== env.LOGIN_THROTTLE_SECRET);
