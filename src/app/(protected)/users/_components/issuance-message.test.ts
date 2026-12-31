import { expect, it } from 'vitest';
import { issuanceMessage } from './issuance-message';

it.each([
  ['create', 'User created.'],
  ['activate', 'Account activated.'],
  ['reissue', 'Credentials replaced.'],
] as const)('describes the actual %s result without revealing credentials', (operation, prefix) => {
  expect(issuanceMessage(operation, { link: 'private' })).toBe(
    prefix + ' Activation link generated.',
  );
  expect(issuanceMessage(operation, { password: 'private' })).toBe(
    prefix + ' Temporary password generated.',
  );
  expect(issuanceMessage(operation, 'accepted')).toBe(prefix + ' Activation email sent.');
  for (const status of ['unconfirmed', 'rejected', 'unavailable'] as const) {
    const message = issuanceMessage(operation, status);
    expect(message.startsWith(prefix)).toBe(true);
    expect(message).not.toMatch(/email sent|undefined/i);
  }
});

it('describes reset delivery', () => {
  expect(issuanceMessage('reset', { password: 'private' })).toBe(
    'Password reset. Temporary password generated.',
  );
});
