import { afterEach, it, expect, vi } from 'vitest';
import { SMTPClient, SMTPError, SMTPErrorStates, Message } from 'emailjs';
import { activationEmail } from './activation-email';
import { emailConfig, sendInvitation } from './smtp';
vi.mock('server-only', () => ({}));
const settings = {
  SMTP_HOST: 'relay.example.org',
  SMTP_PORT: 587,
  SMTP_SECURITY: 'starttls' as const,
  SMTP_USER: 'user',
  SMTP_PASSWORD: 'example',
  SMTP_FROM_ADDRESS: 'sender@example.org',
};
const recipient = { name: '<img src=x> & Jo', email: 'jo@example.org' };
const link = 'https://wfm.example.org/change-password?setup=1#example';
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
it('distinguishes omitted, malformed and disabled flags and parses only decimal ports', () => {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, String(value));
  vi.stubEnv('SMTP_ENABLED', undefined);
  expect(emailConfig().status).toBe('disabled');
  for (const flag of ['', 'FALSE', '1']) {
    vi.stubEnv('SMTP_ENABLED', flag);
    expect(emailConfig().status).toBe('invalid');
  }
  vi.stubEnv('SMTP_ENABLED', 'true');
  for (const port of ['', '0', '65536', '5.87e2', '0x24B', '587.5', ' 587']) {
    vi.stubEnv('SMTP_PORT', port);
    expect(emailConfig().status).toBe('invalid');
  }
  for (const port of ['1', '465', '65535']) {
    vi.stubEnv('SMTP_PORT', port);
    expect(emailConfig()).toMatchObject({ status: 'ready', settings: { SMTP_PORT: Number(port) } });
  }
});
it('requires explicit opt-in, TLS and complete credentials', () => {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, String(value));
  vi.stubEnv('SMTP_ENABLED', 'false');
  expect(emailConfig()).toEqual({ status: 'disabled' });
  vi.stubEnv('SMTP_ENABLED', 'true');
  expect(emailConfig()).toEqual({ status: 'ready', settings });
  vi.stubEnv('SMTP_SECURITY', 'none');
  expect(emailConfig()).toEqual({ status: 'invalid' });
  vi.stubEnv('SMTP_SECURITY', 'tls');
  expect(emailConfig().status).toBe('ready');
  vi.stubEnv('SMTP_PASSWORD', '');
  expect(emailConfig()).toEqual({ status: 'invalid' });
});
it('builds a valid message with escaped HTML, plain text and the original fragment', () => {
  const mail = activationEmail(settings.SMTP_FROM_ADDRESS, recipient, link);
  expect(new Message(mail).checkValidity().isValid).toBe(true);
  expect(mail.to).toBe(recipient.email);
  expect(mail.text).toContain(link);
  expect(mail.text).toContain('24 hours');
  expect(mail.attachment).toMatchObject({
    alternative: true,
    data: expect.stringContaining('&lt;img src=x&gt; &amp; Jo'),
  });
  expect(JSON.stringify(mail.attachment)).toContain(link);
  expect(JSON.stringify(mail.attachment)).not.toContain('<img');
});
it('reports relay acceptance, rejection and uncertain outcomes without returning relay errors', async () => {
  const send = vi
    .spyOn(SMTPClient.prototype, 'sendAsync')
    .mockResolvedValueOnce(activationEmail(settings.SMTP_FROM_ADDRESS, recipient, link))
    .mockRejectedValueOnce(SMTPError.create(link, SMTPErrorStates.BADRESPONSE))
    .mockRejectedValueOnce(SMTPError.create(link, SMTPErrorStates.AUTHFAILED))
    .mockRejectedValueOnce(new Error(link));
  for (const expected of ['accepted', 'rejected', 'unavailable', 'unconfirmed'])
    expect(await sendInvitation(settings, recipient, link)).toBe(expected);
  expect(send).toHaveBeenCalledTimes(4);
});
it('bounds total wait and closes a stalled transport', async () => {
  vi.useFakeTimers();
  vi.spyOn(SMTPClient.prototype, 'sendAsync').mockImplementation(() => new Promise(() => {}));
  const close = vi.spyOn(SMTPClient.prototype, 'close');
  const result = sendInvitation(
    { ...settings, SMTP_SECURITY: 'tls', SMTP_PORT: 465 },
    recipient,
    link,
  );
  await vi.advanceTimersByTimeAsync(15000);
  expect(await result).toBe('unconfirmed');
  expect(close).toHaveBeenCalledOnce();
});
