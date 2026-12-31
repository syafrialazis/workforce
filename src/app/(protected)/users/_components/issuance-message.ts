const outcomes = {
  create: 'User created.',
  activate: 'Account activated.',
  reissue: 'Credentials replaced.',
  reset: 'Password reset.',
};

const submissions = {
  accepted: 'Activation email sent.',
  rejected: 'The mail server rejected the submission.',
  unavailable: 'The mail server is currently unavailable.',
  unconfirmed: 'Email submission could not be confirmed.',
};

export function issuanceMessage(
  operation: keyof typeof outcomes,
  result: keyof typeof submissions | { link: string } | { password: string },
) {
  const detail =
    typeof result === 'string'
      ? submissions[result]
      : 'link' in result
        ? 'Activation link generated.'
        : 'Temporary password generated.';
  return outcomes[operation] + ' ' + detail;
}
