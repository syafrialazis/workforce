import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

const migration = '20261220000100_review_foundation';
let db: DatabaseSync;
const apply = (name: string) =>
  db.exec(readFileSync('prisma/migrations/' + name + '/migration.sql', 'utf8'));
const rows = (sql: string) => db.prepare(sql).all();
const reject = (sql: string) => expect(() => db.exec(sql)).toThrow();
const upload = (id: string) => `INSERT INTO WorkOrderEvidence
 VALUES ('${id}','o','photo','image.png','image/png',20,lower(hex(zeroblob(32))),'worker',CURRENT_TIMESTAMP)`;
const submit = `UPDATE WorkOrder SET executionStatus='AWAITING_REVIEW', submittedAt=CURRENT_TIMESTAMP,
 responses='{"reading":"original"}', revision=1`;
const claim = `UPDATE WorkOrder SET reviewerId='reviewer', reviewerClaimedAt=CURRENT_TIMESTAMP,
 executionStatus='UNDER_REVIEW', revision=revision+1`;
const review = `INSERT INTO WorkOrderReview(id,submissionId,reviewerId,updatedAt)
 SELECT 'review',id,'reviewer',CURRENT_TIMESTAMP FROM WorkOrderSubmission WHERE number=1`;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  for (const name of readdirSync('prisma/migrations').sort()) {
    if (/^\d+_/.test(name) && name < migration) apply(name);
  }
  db.exec(`
 INSERT INTO User(id,name,email,passwordHash,role,updatedAt) VALUES
 ('worker','Worker','worker@example.org','unused','WORKER',CURRENT_TIMESTAMP),
 ('reviewer','Reviewer','reviewer@example.org','unused','REVIEWER',CURRENT_TIMESTAMP);
 INSERT INTO WorkOrderTemplate(id,publishedNameKey,createdBy,updatedBy,updatedAt)
 VALUES('t','inspection','worker','worker',CURRENT_TIMESTAMP);
 INSERT INTO WorkOrderTemplateVersion(id,templateId,version,name,definition,publishedBy)
 VALUES('v','t',1,'Inspection','{"fields":[{"id":"photo"},{"id":"reading"}]}','worker');
 INSERT INTO WorkOrder(id,referenceNumber,title,templateVersionId,status,publishedAt,firstPublishedAt,
 assignedToId,claimedAt,createdBy,updatedBy,updatedAt)
 VALUES('o','WO-202612-000001','Inspect','v','PUBLISHED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,
 'worker',CURRENT_TIMESTAMP,'worker','worker',CURRENT_TIMESTAMP);
 UPDATE WorkOrder SET executionStatus='IN_PROGRESS', startedAt=CURRENT_TIMESTAMP;
 ${upload('a')};
 `);
});
afterEach(() => db.close());

it('backfills the existing attempt without changing ownership, history, evidence or session revocation', () => {
  db.exec(`${submit};
 INSERT INTO WorkOrderHistory(id,workOrderId,referenceNumber,event,revision,actorId)
 VALUES('event','o','WO-202612-000001','SUBMITTED_FOR_REVIEW',1,'worker')`);
  const original = rows('SELECT * FROM WorkOrder');
  const history = rows('SELECT * FROM WorkOrderHistory');
  const files = rows('SELECT * FROM WorkOrderEvidence');
  apply(migration);
  expect(rows('SELECT * FROM WorkOrder')).toEqual([
    {
      ...original[0],
      reviewerId: null,
      reviewerClaimedAt: null,
      completedAt: null,
      submissionNumber: 1,
    },
  ]);
  expect(rows('SELECT * FROM WorkOrderEvidence')).toEqual(files);
  const [snapshot] = rows('SELECT * FROM WorkOrderSubmission');
  expect(snapshot).toMatchObject({
    number: 1,
    submittedBy: 'worker',
    responses: '{"reading":"original"}',
    revision: 1,
  });
  expect(rows('SELECT * FROM WorkOrderHistory')).toEqual([
    { ...history[0], submissionId: snapshot!.id },
  ]);
  expect(rows('SELECT * FROM WorkOrderSubmissionEvidence')).toEqual([
    { submissionId: snapshot!.id, fieldId: 'photo', evidenceId: 'a' },
  ]);
  expect(rows('PRAGMA foreign_key_check')).toEqual([]);
  expect(rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  db.exec("UPDATE User SET isActive=0 WHERE id='reviewer'");
  expect(rows("SELECT sessionVersion FROM User WHERE id='reviewer'")).toEqual([
    { sessionVersion: 1 },
  ]);
  reject(claim);
});

it('preserves repeated submissions, seals reviews and reuses unchanged evidence', () => {
  apply(migration);
  reject(claim);
  db.exec(submit);
  reject(review);
  reject(claim.replace("'reviewer'", "'worker'"));
  db.exec(claim);
  reject('UPDATE WorkOrder SET reviewerId=NULL,revision=revision+1');
  reject("UPDATE WorkOrder SET executionStatus='REVISION_REQUESTED',revision=revision+1");
  db.exec(review);
  reject('UPDATE WorkOrderReview SET fieldComments=\'{"unknown":"x"}\'');
  reject(
    "UPDATE WorkOrderReview SET decision='REQUEST_REVISION',remarks='   ',finalizedAt=CURRENT_TIMESTAMP",
  );
  db.exec(`
 UPDATE WorkOrderReview SET fieldComments='{"photo":"Retake"}',decision='REQUEST_REVISION',
 remarks='Improve clarity',finalizedAt=CURRENT_TIMESTAMP;
 UPDATE WorkOrder SET executionStatus='REVISION_REQUESTED',revision=revision+1;
 DELETE FROM WorkOrderCurrentEvidence;
 `);
  reject("DELETE FROM WorkOrderEvidence WHERE id='a'");
  reject("UPDATE WorkOrderReview SET remarks='edited'");
  reject('DELETE FROM WorkOrderReview');
  reject(review.replace('INSERT', 'INSERT OR REPLACE'));
  reject("UPDATE WorkOrderSubmission SET responses='{}'");
  reject('DELETE FROM WorkOrderSubmissionEvidence');
  db.exec(upload('b'));
  const resubmit = `UPDATE WorkOrder SET executionStatus='UNDER_REVIEW',revision=revision+1,
 submittedAt=CURRENT_TIMESTAMP,responses='{"reading":"corrected"}'`;
  db.exec(resubmit);
  reject(
    "INSERT OR REPLACE INTO WorkOrderSubmissionEvidence SELECT id,'photo','b' FROM WorkOrderSubmission WHERE number=1",
  );
  db.exec(`
 INSERT INTO WorkOrderReview(id,submissionId,reviewerId,updatedAt,decision,remarks,finalizedAt)
 SELECT 'second',id,'reviewer',CURRENT_TIMESTAMP,'REQUEST_REVISION','Check',CURRENT_TIMESTAMP
 FROM WorkOrderSubmission WHERE number=2;
 UPDATE WorkOrder SET executionStatus='REVISION_REQUESTED',revision=revision+1;
 ${resubmit};
 INSERT INTO WorkOrderReview(id,submissionId,reviewerId,updatedAt,decision,finalizedAt)
 SELECT 'third',id,'reviewer',CURRENT_TIMESTAMP,'APPROVE',CURRENT_TIMESTAMP
 FROM WorkOrderSubmission WHERE number=3;
 UPDATE WorkOrder SET executionStatus='COMPLETED',revision=revision+1,
 completedAt=(SELECT finalizedAt FROM WorkOrderReview WHERE id='third');
 `);
  expect(
    rows(
      'SELECT number,responses,evidenceId FROM WorkOrderSubmission s JOIN WorkOrderSubmissionEvidence e ON s.id=e.submissionId ORDER BY number',
    ),
  ).toEqual([
    { number: 1, responses: '{"reading":"original"}', evidenceId: 'a' },
    { number: 2, responses: '{"reading":"corrected"}', evidenceId: 'b' },
    { number: 3, responses: '{"reading":"corrected"}', evidenceId: 'b' },
  ]);
  expect(rows('SELECT assignedToId,reviewerId,submissionNumber FROM WorkOrder')).toEqual([
    { assignedToId: 'worker', reviewerId: 'reviewer', submissionNumber: 3 },
  ]);
  reject(resubmit);
  expect(rows('PRAGMA foreign_key_check')).toEqual([]);
});

const assignmentMigration = '20261221000100_assignment_foundation';

it('snapshots a resubmission exactly once when the reviewer leaves during revision', () => {
  apply(migration);
  db.exec(`${addUsers}; ${submit}; ${claim}; ${review};
    UPDATE WorkOrderReview SET remarks='Revise',decision='REQUEST_REVISION',finalizedAt=CURRENT_TIMESTAMP;
    UPDATE WorkOrder SET executionStatus='REVISION_REQUESTED',revision=revision+1;`);
  apply(assignmentMigration);
  db.exec(`UPDATE WorkOrder SET reviewerId=NULL,reviewerClaimedAt=NULL,updatedBy='admin',updatedAt=CURRENT_TIMESTAMP,revision=revision+1;
    UPDATE WorkOrder SET executionStatus='AWAITING_REVIEW',updatedBy='worker',responses='{}',
      submittedAt=CURRENT_TIMESTAMP,revision=revision+1;
    ${claim};`);
  expect(rows('SELECT number FROM WorkOrderSubmission ORDER BY number')).toEqual([
    { number: 1 },
    { number: 2 },
  ]);
  expect(rows('SELECT finalizedById FROM WorkOrderReview')).toEqual([
    { finalizedById: 'reviewer' },
  ]);
  expect(rows('SELECT evidenceId FROM WorkOrderSubmissionEvidence')).toEqual([
    { evidenceId: 'a' },
    { evidenceId: 'a' },
  ]);
  expect(rows('PRAGMA foreign_key_check')).toEqual([]);
});
const addUsers = `INSERT INTO User(id,name,email,passwordHash,role,updatedAt) VALUES
 ('admin','Admin','admin@example.org','unused','ADMIN',CURRENT_TIMESTAMP),
 ('new','New','new@example.org','unused','WORKER',CURRENT_TIMESTAMP),
 ('next','Next','next@example.org','unused','REVIEWER',CURRENT_TIMESTAMP)`;

it('preserves drafts and immutable evidence across migration, vacancies and a new reviewer', () => {
  apply(migration);
  db.exec(`${addUsers}; ${submit}; ${claim}; ${review};
    UPDATE WorkOrderReview SET remarks='Check photo',draftSavedAt=CURRENT_TIMESTAMP;`);
  const snapshot = rows('SELECT * FROM WorkOrderSubmission');
  const links = rows('SELECT * FROM WorkOrderSubmissionEvidence');
  apply(assignmentMigration);
  expect(rows('SELECT draftSavedById FROM WorkOrderReview')).toEqual([
    { draftSavedById: 'reviewer' },
  ]);
  // The assignment trigger takes the release time from the order's updatedAt.
  db.exec(`UPDATE WorkOrder SET updatedBy='admin',updatedAt=CURRENT_TIMESTAMP,revision=revision+1,assignedToId=NULL,claimedAt=NULL,startedAt=NULL;
    UPDATE WorkOrder SET updatedAt=CURRENT_TIMESTAMP,revision=revision+1,reviewerId=NULL,reviewerClaimedAt=NULL,executionStatus='AWAITING_REVIEW';
    UPDATE WorkOrder SET revision=revision+1,reviewerId='next',reviewerClaimedAt=CURRENT_TIMESTAMP,executionStatus='UNDER_REVIEW';`);
  reject(
    "UPDATE WorkOrderReview SET decision='APPROVE',finalizedAt=CURRENT_TIMESTAMP,finalizedById='reviewer'",
  );
  db.exec(`UPDATE WorkOrderReview SET decision='APPROVE',finalizedAt=CURRENT_TIMESTAMP,finalizedById='next';
    UPDATE WorkOrder SET revision=revision+1,executionStatus='COMPLETED',completedAt=(SELECT finalizedAt FROM WorkOrderReview);`);
  expect(
    rows('SELECT reviewerId,remarks,draftSavedById,finalizedById FROM WorkOrderReview'),
  ).toEqual([
    {
      reviewerId: 'reviewer',
      remarks: 'Check photo',
      draftSavedById: 'reviewer',
      finalizedById: 'next',
    },
  ]);
  expect(rows('SELECT * FROM WorkOrderSubmission')).toEqual(snapshot);
  expect(rows('SELECT * FROM WorkOrderSubmissionEvidence')).toEqual(links);
  expect(rows('SELECT userId,endReason FROM WorkOrderAssignment ORDER BY userId')).toEqual([
    { userId: 'next', endReason: 'COMPLETED' },
    { userId: 'reviewer', endReason: 'RELEASED' },
    { userId: 'worker', endReason: 'RELEASED' },
  ]);
  reject("UPDATE WorkOrderAssignment SET userId='new'");
  reject('DELETE FROM WorkOrderSubmission');
  expect(rows('PRAGMA foreign_key_check')).toEqual([]);
});

it('binds requests to the open period and preserves prior execution on replacement', () => {
  apply(migration);
  db.exec(`${addUsers}; UPDATE WorkOrder SET responses='{}',draftSavedAt=CURRENT_TIMESTAMP;`);
  apply(assignmentMigration);
  const request = (id: string, reason = 'Help') => `INSERT INTO WorkOrderAssignmentRequest
    (id,workOrderId,assignmentId,role,type,requestedById,reason,creationRequestId)
    SELECT '${id}','o',id,'WORKER','RELEASE','worker','${reason}','${id}' FROM WorkOrderAssignment WHERE userId='worker'`;
  reject(request('blank', '  '));
  db.exec(request('one'));
  reject(request('duplicate'));
  reject("UPDATE WorkOrderAssignmentRequest SET reason='changed'");
  reject(
    "UPDATE WorkOrderAssignmentRequest SET status='REJECTED',resolvedById='worker',resolvedAt=CURRENT_TIMESTAMP,resolutionReason='No'",
  );
  db.exec(
    "UPDATE WorkOrderAssignmentRequest SET status='WITHDRAWN',resolvedById='worker',resolvedAt=CURRENT_TIMESTAMP,resolutionReason='Withdrawn'",
  );
  reject("UPDATE WorkOrderAssignmentRequest SET status='PENDING'");
  const transfer = `UPDATE WorkOrder SET assignedToId='new',claimedAt=CURRENT_TIMESTAMP,
    revision=revision+1,startedAt=NULL,executionStatus=NULL`;
  reject(transfer);
  db.exec(transfer + ",updatedBy='admin'");
  reject(request('stale'));
  expect(rows('SELECT responses,draftSavedById,startedAt FROM WorkOrder')).toEqual([
    { responses: '{}', draftSavedById: 'worker', startedAt: null },
  ]);
  expect(
    rows(
      'SELECT userId,endReason,startedAt IS NOT NULL AS started FROM WorkOrderAssignment ORDER BY userId',
    ),
  ).toEqual([
    { userId: 'new', endReason: null, started: 0 },
    { userId: 'worker', endReason: 'REASSIGNED', started: 1 },
  ]);
  expect(rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
});

it('preserves history and sealed evidence when amending a waiting order', () => {
  apply(migration);
  db.exec(submit);
  apply(assignmentMigration);
  apply('20261221000200_cancellation');
  db.exec(`
    INSERT INTO User(id,name,email,passwordHash,role,updatedAt)
    VALUES('admin','Admin','admin@example.org','unused','ADMIN',CURRENT_TIMESTAMP);
    INSERT INTO WorkOrderHistory(id,workOrderId,referenceNumber,event,revision,actorId)
    VALUES('event','o','WO-202612-000001','SUBMITTED_FOR_REVIEW',1,'worker');
  `);
  const snapshot = () =>
    [
      'WorkOrderHistory',
      'WorkOrderSubmission',
      'WorkOrderSubmissionEvidence',
      'WorkOrderEvidence',
      'WorkOrderCurrentEvidence',
      'WorkOrderAssignment',
    ].map((table) => rows('SELECT * FROM ' + table));
  const original = snapshot();
  apply('20261221000300_amendments');
  const change = "UPDATE WorkOrder SET priority='HIGH',revision=revision+1";
  reject(change);
  reject(change + ",updatedBy='admin',title='Replaced'");
  reject(change + ",updatedBy='admin',responses=NULL");
  db.exec(change + ",updatedBy='admin'");
  expect(snapshot()).toEqual(original);
  expect(rows('PRAGMA foreign_key_check')).toEqual([]);
  expect(rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
});

it('upgrades populated review assignments and freezes evidence and drafts on cancellation', () => {
  apply(migration);
  db.exec(submit + ';' + claim + ';' + review);
  apply(assignmentMigration);
  const tables = [
    'WorkOrderAssignment',
    'WorkOrderSubmission',
    'WorkOrderSubmissionEvidence',
    'WorkOrderCurrentEvidence',
    'WorkOrderEvidence',
    'WorkOrderReview',
  ];
  const snapshot = () => tables.map((t) => rows('SELECT * FROM ' + t));
  const before = snapshot();
  apply('20261221000200_cancellation');
  expect(snapshot()).toEqual(before);
  db.exec(
    "INSERT INTO User(id,name,email,passwordHash,role,updatedAt) VALUES('admin','Admin','admin@example.org','unused','ADMIN',CURRENT_TIMESTAMP)",
  );
  const cancel =
    "UPDATE WorkOrder SET cancelledAt=CURRENT_TIMESTAMP,revision=revision+1,updatedBy='admin'";
  reject(cancel + ",title='altered'");
  db.exec(cancel);
  expect(snapshot().slice(1)).toEqual(before.slice(1));
  reject('UPDATE WorkOrder SET cancelledAt=NULL');
  reject('DELETE FROM WorkOrderCurrentEvidence');
  reject("UPDATE WorkOrderReview SET remarks='changed'");
  expect(rows('PRAGMA foreign_key_check')).toEqual([]);
  expect(rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
});
