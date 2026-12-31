import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

export type WriterScenario =
  | { kind: 'hold' }
  | { kind: 'release' }
  | { kind: 'reference' }
  | { kind: 'publish'; templateId: string; definition: string; admin: string };

if (!process.send || process.env.NODE_ENV !== 'test') throw Error('Expected test IPC');
const [scenario] = (await once(process, 'message')) as [WriterScenario];
const file = process.argv[2];
if (!file) throw Error('Missing test database path');
const db = new DatabaseSync(file, { timeout: 2000 });
try {
  db.exec('BEGIN IMMEDIATE');
  if (scenario.kind === 'reference') {
    db.exec("INSERT INTO WorkOrderSequence VALUES ('202608', 9)");
  } else if (scenario.kind === 'publish') {
    db.prepare(
      'INSERT INTO WorkOrderTemplateVersion (id,templateId,version,name,definition,publishedBy) VALUES (?,?,2,?,?,?)',
    ).run(crypto.randomUUID(), scenario.templateId, 'Race', scenario.definition, scenario.admin);
  }
  process.send('locked');
  if (scenario.kind === 'hold') await once(process, 'disconnect');
  else await delay(scenario.kind === 'reference' ? 150 : 15);
  db.exec(scenario.kind === 'hold' || scenario.kind === 'release' ? 'ROLLBACK' : 'COMMIT');
} finally {
  db.close();
}
