import 'server-only';
import { requireAdministrator } from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { configuredEmailDomain } from '@/lib/operational-settings';
import { newAccount } from '../validation';
import type { ImportRow } from './workbook';

export async function previewUsers(rows: ImportRow[]) {
  await requireAdministrator();
  const domain = configuredEmailDomain();
  const schema = newAccount(domain);
  const first = new Map<string, number>();
  const results = rows.map((row) => {
    const issues = new Set(row.issues);
    const name = row.name.trim();
    const email = row.email.trim().toLowerCase();
    const rawRole = row.role.trim();
    const role = /^[a-z]+$/i.test(rawRole) ? rawRole.toUpperCase() : rawRole;
    const parsed = schema.safeParse({ name, email, role });
    if (!parsed.success) {
      for (const problem of parsed.error.issues) {
        switch (problem.path[0]) {
          case 'name':
            issues.add(problem.message);
            break;
          case 'email':
            issues.add(
              domain
                ? 'Enter a valid email ending in ' + domain + '.'
                : 'Enter a valid email address.',
            );
            break;
          case 'role':
            issues.add('Missing role');
            break;
        }
      }
    } else if (!issues.size) {
      const previous = first.get(email);
      if (previous) issues.add('Duplicate email from row ' + previous + '.');
      else first.set(email, row.rowNumber);
    }
    // Bound the display of invalid cells, including repeated shared strings.
    return {
      rowNumber: row.rowNumber,
      name: name.slice(0, 120),
      email: email.slice(0, 254),
      role: role.slice(0, 32),
      issues: [...issues],
    };
  });
  if (first.size) {
    const accounts = await db.user.findMany({
      where: { email: { in: [...first.keys()] } },
      select: { email: true },
    });
    const existing = new Set(accounts.map((account) => account.email));
    for (const row of results) {
      if (!row.issues.length && existing.has(row.email)) row.issues.push('Duplicate email');
    }
  }
  return results;
}
