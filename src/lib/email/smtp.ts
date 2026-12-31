import 'server-only';
import { SMTPClient, SMTPError, SMTPErrorStates } from 'emailjs';
import { z } from 'zod';
import { activationEmail } from './activation-email';

const config = z.object({
  SMTP_HOST: z.hostname(),
  SMTP_PORT: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(1).max(65535)),
  SMTP_SECURITY: z.enum(['starttls', 'tls']),
  SMTP_USER: z
    .string()
    .trim()
    .min(1)
    .regex(/^[^\r\n\0]+$/),
  SMTP_PASSWORD: z
    .string()
    .min(1)
    .regex(/^[^\r\n\0]+$/),
  SMTP_FROM_ADDRESS: z.email(),
});
type Settings = z.infer<typeof config>;

export function emailConfig() {
  const enabled = process.env.SMTP_ENABLED;
  if (enabled === undefined || enabled === 'false') return { status: 'disabled' } as const;
  const parsed = config.safeParse(process.env);
  if (enabled !== 'true' || !parsed.success) return { status: 'invalid' } as const;
  return { status: 'ready', settings: parsed.data } as const;
}

export async function sendInvitation(
  settings: Settings,
  recipient: { email: string; name: string },
  link: string,
) {
  const secure = {
    servername: settings.SMTP_HOST,
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2' as const,
  };
  let client: SMTPClient | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    client = new SMTPClient({
      host: settings.SMTP_HOST,
      port: settings.SMTP_PORT,
      user: settings.SMTP_USER,
      password: settings.SMTP_PASSWORD,
      authentication: ['LOGIN', 'PLAIN'],
      ...(settings.SMTP_SECURITY === 'tls' ? { ssl: secure } : { tls: secure }),
      timeout: 8000,
      logger: () => {},
    });
    const submission = client.sendAsync(
      activationEmail(settings.SMTP_FROM_ADDRESS, recipient, link),
    );
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('SMTP timeout')), 15000);
    });
    await Promise.race([submission, deadline]);
    return 'accepted' as const;
  } catch (error) {
    // Relay errors can include addresses, credentials or message text. Return only a fixed status.
    if (error instanceof SMTPError) {
      switch (error.code) {
        case SMTPErrorStates.BADRESPONSE:
          return 'rejected' as const;
        case SMTPErrorStates.AUTHFAILED:
        case SMTPErrorStates.AUTHNOTSUPPORTED:
        case SMTPErrorStates.CONNECTIONAUTH:
        case SMTPErrorStates.COULDNOTCONNECT:
          return 'unavailable' as const;
      }
    }
    return 'unconfirmed' as const;
  } finally {
    clearTimeout(timer);
    client?.close();
  }
}
