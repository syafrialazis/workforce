import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs in Vitest workers before test imports. Paired tests inject their own
// disposable PostgreSQL settings after this SQLite default is established.
const privateSettings =
  /^(DATABASE_|PG|DOTENV_|EVIDENCE_ROOT|NEXTAUTH_|LOGIN_THROTTLE_SECRET|SMTP_|SYNTHETIC_COMMAND)/i;
const operationalSettings =
  /^(APP_TIME_ZONE|USER_EMAIL_DOMAIN|WORKER_RECOMMENDED_ACTIVE_ORDERS|REVIEWER_RECOMMENDED_ACTIVE_ORDERS)$/i;
for (const key of Object.keys(process.env)) {
  if (privateSettings.test(key) || operationalSettings.test(key)) delete process.env[key];
}
process.env.DATABASE_PROVIDER = 'sqlite';
process.env.DOTENV_CONFIG_PATH = join(tmpdir(), randomUUID());
