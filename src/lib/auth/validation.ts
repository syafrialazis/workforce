import { z } from 'zod';
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const password = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => Array.from(value).length <= 128);
export const credentials = z.object({ email, password });
export const permanentPassword = password.refine(
  (value) =>
    Array.from(value).length >= 15 &&
    new Set(value).size > 1 &&
    ![
      'password1234567',
      '123456789012345',
      '1234567890123456',
      'qwertyuiopasdfgh',
      'workforcemanagement',
      'letmeinletmeinletmein',
      'passwordpassword',
      'administrator123',
    ].includes(value.toLowerCase().trim()),
);
export const administrator = credentials.extend({
  name: z.string().trim().min(1).max(120),
  password: permanentPassword,
});
