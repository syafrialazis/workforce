import 'server-only';
import { displayTimeZone } from './date.ts';
import { emailDomain } from './users/validation.ts';

export function applicationTimeZone() {
  return displayTimeZone(process.env.APP_TIME_ZONE);
}

export function configuredEmailDomain() {
  return emailDomain(process.env.USER_EMAIL_DOMAIN);
}
