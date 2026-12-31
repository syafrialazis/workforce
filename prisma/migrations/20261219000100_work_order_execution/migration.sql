BEGIN IMMEDIATE;

ALTER TABLE WorkOrder ADD COLUMN executionStatus TEXT
    CHECK (executionStatus IN ('EN_ROUTE','IN_PROGRESS','AWAITING_REVIEW'));
ALTER TABLE WorkOrder ADD COLUMN enRouteAt DATETIME;
ALTER TABLE WorkOrder ADD COLUMN startedAt DATETIME;
ALTER TABLE WorkOrder ADD COLUMN draftSavedAt DATETIME;
ALTER TABLE WorkOrder ADD COLUMN submittedAt DATETIME;
ALTER TABLE WorkOrder ADD COLUMN responses JSONB
    CONSTRAINT WorkOrder_execution CHECK (
        (executionStatus IS NULL AND enRouteAt IS NULL AND startedAt IS NULL
            AND draftSavedAt IS NULL AND submittedAt IS NULL AND responses IS NULL)
        OR (executionStatus IS NOT NULL AND status = 'PUBLISHED' AND assignedToId IS NOT NULL
            AND (enRouteAt IS NULL OR julianday(enRouteAt) >= julianday(claimedAt) IS TRUE)
            AND (startedAt IS NULL OR julianday(startedAt) >= julianday(coalesce(enRouteAt, claimedAt)) IS TRUE)
            AND (draftSavedAt IS NULL OR julianday(draftSavedAt) >= julianday(startedAt) IS TRUE)
            AND (submittedAt IS NULL OR julianday(submittedAt) >= julianday(coalesce(draftSavedAt,startedAt)) IS TRUE)
            AND (responses IS NULL OR (json_valid(responses) AND json_type(responses) = 'object'
                AND length(CAST(responses AS BLOB)) <= 524288))
            AND (draftSavedAt IS NULL OR responses IS NOT NULL)
            AND (
                (executionStatus = 'EN_ROUTE' AND enRouteAt IS NOT NULL AND startedAt IS NULL
                    AND responses IS NULL AND submittedAt IS NULL)
                OR (executionStatus = 'IN_PROGRESS' AND startedAt IS NOT NULL AND submittedAt IS NULL
                    AND (responses IS NULL) = (draftSavedAt IS NULL))
                OR (executionStatus = 'AWAITING_REVIEW' AND startedAt IS NOT NULL
                    AND submittedAt IS NOT NULL AND responses IS NOT NULL)
            )
        )
    );

CREATE TRIGGER work_order_execution_insert
BEFORE INSERT ON WorkOrder WHEN NEW.executionStatus IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'Execution must start on an existing assignment');
END;

CREATE TRIGGER work_order_execution_update
BEFORE UPDATE ON WorkOrder
WHEN (OLD.status = 'PUBLISHED' AND NEW.templateVersionId IS NOT OLD.templateVersionId)
  OR (OLD.assignedToId IS NOT NULL AND
      (NEW.assignedToId IS NOT OLD.assignedToId OR NEW.claimedAt IS NOT OLD.claimedAt))
  OR (NEW.executionStatus IS NOT NULL AND OLD.assignedToId IS NULL)
  OR (OLD.enRouteAt IS NOT NULL AND NEW.enRouteAt IS NOT OLD.enRouteAt)
  OR (OLD.startedAt IS NOT NULL AND
      (NEW.startedAt IS NOT OLD.startedAt OR NEW.enRouteAt IS NOT OLD.enRouteAt))
  OR (OLD.draftSavedAt IS NOT NULL AND
      (NEW.draftSavedAt IS NULL OR julianday(NEW.draftSavedAt) < julianday(OLD.draftSavedAt)))
  OR (NEW.executionStatus = 'AWAITING_REVIEW' AND OLD.executionStatus IS NOT 'IN_PROGRESS')
  OR OLD.executionStatus = 'AWAITING_REVIEW'
BEGIN
    SELECT RAISE(ABORT, 'Invalid execution transition or change to finalized work');
END;

-- Only metadata is held here. The server-generated id identifies private file content.
CREATE TABLE WorkOrderEvidence (
    id TEXT NOT NULL PRIMARY KEY,
    workOrderId TEXT NOT NULL REFERENCES WorkOrder(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    fieldId TEXT NOT NULL,
    originalName TEXT NOT NULL,
    mediaType TEXT NOT NULL CHECK (mediaType IN ('image/jpeg','image/png','application/pdf','image/heic')),
    sizeBytes INTEGER NOT NULL CHECK (typeof(sizeBytes) = 'integer' AND sizeBytes BETWEEN 1 AND 10485760),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^a-f0-9]*'),
    uploadedBy TEXT NOT NULL REFERENCES User(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    uploadedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX WorkOrderEvidence_workOrderId_fieldId_key ON WorkOrderEvidence(workOrderId,fieldId);

CREATE TRIGGER evidence_insert
BEFORE INSERT ON WorkOrderEvidence
WHEN NOT EXISTS (SELECT 1 FROM WorkOrder WHERE id = NEW.workOrderId
    AND executionStatus = 'IN_PROGRESS' AND assignedToId = NEW.uploadedBy)
    OR EXISTS (SELECT 1 FROM WorkOrderEvidence WHERE id = NEW.id
        OR (workOrderId = NEW.workOrderId AND fieldId = NEW.fieldId))
BEGIN
    SELECT RAISE(ABORT, 'Evidence requires an active assignment and unused identity');
END;

-- Replace by deleting and inserting a fresh identity in the same transaction.
CREATE TRIGGER evidence_update BEFORE UPDATE ON WorkOrderEvidence
BEGIN
    SELECT RAISE(ABORT, 'Evidence metadata is immutable');
END;

CREATE TRIGGER evidence_delete BEFORE DELETE ON WorkOrderEvidence
WHEN NOT EXISTS (SELECT 1 FROM WorkOrder WHERE id = OLD.workOrderId AND executionStatus = 'IN_PROGRESS')
BEGIN
    SELECT RAISE(ABORT, 'Submitted evidence cannot be removed');
END;

-- SQLite requires rebuilding the history table to extend its event constraint.
CREATE TABLE "new_WorkOrderHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workOrderId" TEXT,
    "referenceNumber" TEXT NOT NULL,
    "event" TEXT NOT NULL CHECK ("event" IN ('CREATED','UPDATED','TEMPLATE_CHANGED','PUBLISHED','UNPUBLISHED','DELETED','CLAIMED','WORKLOAD_THRESHOLD_EXCEEDED',
        'EN_ROUTE','WORK_STARTED','RESPONSES_SAVED','EVIDENCE_ADDED','EVIDENCE_REPLACED','EVIDENCE_REMOVED','SUBMITTED_FOR_REVIEW')),
    "revision" INTEGER NOT NULL CHECK ("revision" >= 0),
    "templateVersionId" TEXT,
    "previousVersionId" TEXT,
    "actorId" TEXT NOT NULL,
    "creationRequestId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fieldId" TEXT,
    "activeWorkload" INTEGER,
    "recommendedWorkload" INTEGER,
    CHECK (
        ("event" <> 'WORKLOAD_THRESHOLD_EXCEEDED' AND "activeWorkload" IS NULL AND "recommendedWorkload" IS NULL)
        OR ("event" = 'WORKLOAD_THRESHOLD_EXCEEDED' AND typeof("activeWorkload") = 'integer'
            AND typeof("recommendedWorkload") = 'integer' AND "recommendedWorkload" > 0
            AND "activeWorkload" = "recommendedWorkload" + 1)
    ),
    CHECK ((event IN ('EVIDENCE_ADDED','EVIDENCE_REPLACED','EVIDENCE_REMOVED')) = (fieldId IS NOT NULL)),
    CHECK (("event" = 'CREATED') = ("creationRequestId" IS NOT NULL)),
    CONSTRAINT "WorkOrderHistory_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderHistory_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderHistory_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
INSERT INTO "new_WorkOrderHistory" (
    id, workOrderId, referenceNumber, event, revision, templateVersionId,
    previousVersionId, actorId, creationRequestId, createdAt, activeWorkload, recommendedWorkload
)
SELECT id, workOrderId, referenceNumber, event, revision, templateVersionId,
       previousVersionId, actorId, creationRequestId, createdAt, activeWorkload, recommendedWorkload
FROM "WorkOrderHistory";

-- This trigger references history and must be restored after the rename.
DROP TRIGGER work_order_insert;
DROP TABLE "WorkOrderHistory";
ALTER TABLE "new_WorkOrderHistory" RENAME TO "WorkOrderHistory";

CREATE INDEX "WorkOrderHistory_workOrderId_createdAt_idx" ON "WorkOrderHistory"("workOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkOrderHistory_referenceNumber_createdAt_idx" ON "WorkOrderHistory"("referenceNumber", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderHistory_actorId_creationRequestId_key" ON "WorkOrderHistory"("actorId", "creationRequestId");


-- SQLite REPLACE may skip delete triggers. Reject collisions before replacement.
CREATE TRIGGER work_order_insert
BEFORE INSERT ON WorkOrder
WHEN EXISTS (SELECT 1 FROM WorkOrder WHERE id = NEW.id OR referenceNumber = NEW.referenceNumber)
  OR EXISTS (SELECT 1 FROM WorkOrderHistory WHERE referenceNumber = NEW.referenceNumber)
BEGIN
    SELECT RAISE(ABORT, 'Work order identity already issued');
END;

COMMIT;
