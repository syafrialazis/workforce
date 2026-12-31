import 'server-only';
import type { MessageHeaders } from 'emailjs';

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function activationEmail(
  from: string,
  recipient: { name: string; email: string },
  link: string,
): MessageHeaders {
  const instructions =
    'Connect to your organization’s VPN and set your password to finish setting up your Workforce account.';
  const notice =
    'This link expires 24 hours after issuance and can be used once. Do not forward it. If you did not expect this invitation, contact your administrator.';
  return {
    from: 'Workforce <' + from + '>',
    to: recipient.email,
    subject: 'Activate your Workforce account',
    text: ['Hello ' + recipient.name + ',', instructions, link, notice, 'Workforce'].join('\n\n'),
    attachment: {
      alternative: true,
      data: `<!doctype html><html lang="en"><body style="margin:0;background:#f1f5f9;padding:24px 12px">
  <div style="max-width:520px;margin:auto;padding:24px;background:white;color:#0f172a;font:16px/1.6 Arial,sans-serif">
  <strong style="color:#1d4ed8;font-size:20px">Workforce</strong>
  <p>Hello ${escapeHtml(recipient.name)},</p><p>${instructions}</p>
  <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#1d4ed8;color:white;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Activate my Workforce account</a></p>
  <p style="color:#475569;font-size:14px">${notice}</p></div></body></html>`,
    },
  };
}
