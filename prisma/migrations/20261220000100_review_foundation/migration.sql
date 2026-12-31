-- Rebuild dependent tables with foreign keys enabled. Preserve original column order.
BEGIN IMMEDIATE;
CREATE TEMP TABLE saved_history AS SELECT * FROM WorkOrderHistory;
CREATE TEMP TABLE saved_evidence AS SELECT * FROM WorkOrderEvidence;
CREATE TEMP TABLE saved_orders AS SELECT * FROM WorkOrder;
DROP TABLE WorkOrderHistory;
DROP TABLE WorkOrderEvidence;
DROP TABLE WorkOrder;

CREATE TABLE "WorkOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "referenceNumber" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0 CHECK ("revision" >= 0),
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "targetAsset" TEXT,
    "location" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL' CHECK ("priority" IN ('LOW','NORMAL','HIGH','URGENT')),
    "status" TEXT NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT','PUBLISHED')),
    "dueDate" TEXT CHECK ("dueDate" IS NULL OR (
        length("dueDate") = 10 AND date("dueDate", '+0 days') IS "dueDate"
    )),
    "templateVersionId" TEXT NOT NULL,
    "publishedAt" DATETIME,
    "firstPublishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "latitude" REAL,
    "longitude" REAL
    CONSTRAINT "WorkOrder_coordinates" CHECK (
        ("latitude" IS NULL AND "longitude" IS NULL)
        OR (typeof("latitude") IN ('integer', 'real') AND "latitude" BETWEEN -90 AND 90
            AND typeof("longitude") IN ('integer', 'real') AND "longitude" BETWEEN -180 AND 180)
    ),
    "assignedToId" TEXT
    REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "claimedAt" DATETIME
    CONSTRAINT "WorkOrder_assignment" CHECK (
        ("assignedToId" IS NULL AND "claimedAt" IS NULL) OR
        ("assignedToId" IS NOT NULL AND "claimedAt" IS NOT NULL AND "status" = 'PUBLISHED')
    ),
    executionStatus TEXT
    CHECK (executionStatus IN ('EN_ROUTE','IN_PROGRESS','AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED','COMPLETED')),
    enRouteAt DATETIME,
    startedAt DATETIME,
    draftSavedAt DATETIME,
    submittedAt DATETIME,
    responses JSONB
    CONSTRAINT WorkOrder_execution CHECK (
        (executionStatus IS NULL AND enRouteAt IS NULL AND startedAt IS NULL
            AND draftSavedAt IS NULL AND submittedAt IS NULL AND responses IS NULL)
        OR (executionStatus IS NOT NULL AND status = 'PUBLISHED' AND assignedToId IS NOT NULL
            AND (enRouteAt IS NULL OR julianday(enRouteAt) >= julianday(claimedAt) IS TRUE)
            AND (startedAt IS NULL OR julianday(startedAt) >= julianday(coalesce(enRouteAt, claimedAt)) IS TRUE)
            AND (draftSavedAt IS NULL OR julianday(draftSavedAt) >= julianday(startedAt) IS TRUE)
            AND (submittedAt IS NULL OR executionStatus = 'REVISION_REQUESTED' OR julianday(submittedAt) >= julianday(coalesce(draftSavedAt,startedAt)) IS TRUE)
            AND (responses IS NULL OR (json_valid(responses) AND json_type(responses) = 'object'
                AND length(CAST(responses AS BLOB)) <= 524288))
            AND (draftSavedAt IS NULL OR responses IS NOT NULL)
            AND (
                (executionStatus = 'EN_ROUTE' AND enRouteAt IS NOT NULL AND startedAt IS NULL
                    AND responses IS NULL AND submittedAt IS NULL)
                OR (executionStatus = 'IN_PROGRESS' AND startedAt IS NOT NULL AND submittedAt IS NULL
                    AND (responses IS NULL) = (draftSavedAt IS NULL))
                OR (executionStatus IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED','COMPLETED') AND startedAt IS NOT NULL
                    AND submittedAt IS NOT NULL AND responses IS NOT NULL)
            )
        )
    ),
    reviewerId TEXT REFERENCES User(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    reviewerClaimedAt DATETIME,
    completedAt DATETIME,
    submissionNumber INTEGER NOT NULL DEFAULT 0 CHECK(typeof(submissionNumber)='integer' AND submissionNumber >= 0),
    CHECK ((reviewerId IS NOT NULL) = (executionStatus IS 'UNDER_REVIEW' OR executionStatus IS 'REVISION_REQUESTED' OR executionStatus IS 'COMPLETED')),
    CHECK ((reviewerId IS NULL) = (reviewerClaimedAt IS NULL)),
    CHECK (reviewerId IS NULL OR reviewerId <> assignedToId),
    CHECK ((completedAt IS NOT NULL) = (executionStatus IS 'COMPLETED')),
    CHECK ("referenceNumber" GLOB 'WO-[0-9][0-9][0-9][0-9][0-1][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]'
        AND substr("referenceNumber", 8, 2) BETWEEN '01' AND '12'
        AND substr("referenceNumber", 11) <> '000000'),
    CHECK (("status" = 'PUBLISHED') = ("publishedAt" IS NOT NULL)),
    CHECK ("publishedAt" IS NULL OR "firstPublishedAt" IS NOT NULL),
    CONSTRAINT "WorkOrder_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);


INSERT INTO WorkOrder SELECT *, NULL,NULL,NULL, submittedAt IS NOT NULL FROM saved_orders;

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

INSERT INTO WorkOrderEvidence SELECT * FROM saved_evidence;

CREATE TABLE "WorkOrderCurrentEvidence" (
    "workOrderId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,

    PRIMARY KEY ("workOrderId", "fieldId"),
    CONSTRAINT "WorkOrderCurrentEvidence_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderCurrentEvidence_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "WorkOrderEvidence" ("id") ON DELETE CASCADE ON UPDATE RESTRICT
);

-- CreateTable
CREATE TABLE "WorkOrderSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workOrderId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "templateVersionId" TEXT NOT NULL,
    "responses" JSONB NOT NULL,
    "submittedBy" TEXT NOT NULL,
    "submittedAt" DATETIME NOT NULL,
    "revision" INTEGER NOT NULL,
    CONSTRAINT "WorkOrderSubmission_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderSubmission_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderSubmission_submittedBy_fkey" FOREIGN KEY ("submittedBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- CreateTable
CREATE TABLE "WorkOrderSubmissionEvidence" (
    "submissionId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,

    PRIMARY KEY ("submissionId", "fieldId"),
    CONSTRAINT "WorkOrderSubmissionEvidence_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "WorkOrderSubmission" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderSubmissionEvidence_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "WorkOrderEvidence" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- CreateTable
CREATE TABLE "WorkOrderReview" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "submissionId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "fieldComments" JSONB NOT NULL DEFAULT '{}',
    "remarks" TEXT,
    "decision" TEXT,
    "draftSavedAt" DATETIME,
    "finalizedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CHECK (json_valid(fieldComments) AND json_type(fieldComments)='object'
        AND length(CAST(fieldComments AS BLOB)) <= 262144),
    CHECK (remarks IS NULL OR length(remarks) <= 5000),
    CHECK (decision IN ('APPROVE','REQUEST_REVISION')),
    CHECK (finalizedAt IS NULL OR (decision IS NOT NULL AND
        (decision <> 'REQUEST_REVISION' OR length(trim(coalesce(remarks,''),char(9,10,13,32))) > 0))),
    CONSTRAINT "WorkOrderReview_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "WorkOrderSubmission" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);


CREATE TABLE "WorkOrderHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workOrderId" TEXT,
    "referenceNumber" TEXT NOT NULL,
    "event" TEXT NOT NULL CHECK ("event" IN ('CREATED','UPDATED','TEMPLATE_CHANGED','PUBLISHED','UNPUBLISHED','DELETED','CLAIMED','WORKLOAD_THRESHOLD_EXCEEDED',
        'EN_ROUTE','WORK_STARTED','RESPONSES_SAVED','EVIDENCE_ADDED','EVIDENCE_REPLACED','EVIDENCE_REMOVED','SUBMITTED_FOR_REVIEW','REVIEW_CLAIMED','REVIEW_DRAFT_SAVED','REVISION_REQUESTED','RESUBMITTED_FOR_REVIEW','REVIEW_APPROVED')),
    "revision" INTEGER NOT NULL CHECK ("revision" >= 0),
    "templateVersionId" TEXT,
    "previousVersionId" TEXT,
    "actorId" TEXT NOT NULL,
    "creationRequestId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fieldId" TEXT,
    "activeWorkload" INTEGER,
    "recommendedWorkload" INTEGER,
    submissionId TEXT REFERENCES WorkOrderSubmission(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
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

CREATE UNIQUE INDEX "WorkOrder_referenceNumber_key" ON "WorkOrder"("referenceNumber");
CREATE INDEX "WorkOrder_reviewerId_executionStatus_idx" ON "WorkOrder"("reviewerId", "executionStatus");
CREATE INDEX "WorkOrder_executionStatus_submittedAt_idx" ON "WorkOrder"("executionStatus", "submittedAt");
CREATE INDEX "WorkOrder_status_updatedAt_idx" ON "WorkOrder"("status", "updatedAt");
CREATE INDEX "WorkOrder_assignedToId_status_idx" ON "WorkOrder"("assignedToId", "status");
CREATE INDEX "WorkOrder_templateVersionId_idx" ON "WorkOrder"("templateVersionId");
CREATE INDEX "WorkOrder_dueDate_idx" ON "WorkOrder"("dueDate");
CREATE INDEX "WorkOrderHistory_workOrderId_createdAt_idx" ON "WorkOrderHistory"("workOrderId", "createdAt");
CREATE INDEX "WorkOrderHistory_referenceNumber_createdAt_idx" ON "WorkOrderHistory"("referenceNumber", "createdAt");
CREATE UNIQUE INDEX "WorkOrderHistory_actorId_creationRequestId_key" ON "WorkOrderHistory"("actorId", "creationRequestId");
CREATE UNIQUE INDEX "WorkOrderCurrentEvidence_evidenceId_key" ON "WorkOrderCurrentEvidence"("evidenceId");
CREATE UNIQUE INDEX "WorkOrderSubmission_workOrderId_number_key" ON "WorkOrderSubmission"("workOrderId", "number");
CREATE INDEX "WorkOrderSubmissionEvidence_evidenceId_idx" ON "WorkOrderSubmissionEvidence"("evidenceId");
CREATE UNIQUE INDEX "WorkOrderReview_submissionId_key" ON "WorkOrderReview"("submissionId");

INSERT INTO WorkOrderCurrentEvidence SELECT workOrderId,fieldId,id FROM WorkOrderEvidence;
INSERT INTO WorkOrderSubmission
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2)
    || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))), id,1,templateVersionId,responses,assignedToId,submittedAt,revision
FROM WorkOrder WHERE executionStatus='AWAITING_REVIEW';
INSERT INTO WorkOrderSubmissionEvidence
SELECT s.id,c.fieldId,c.evidenceId FROM WorkOrderSubmission s
JOIN WorkOrderCurrentEvidence c ON c.workOrderId=s.workOrderId;
INSERT INTO WorkOrderHistory SELECT h.*,s.id FROM saved_history h
LEFT JOIN WorkOrderSubmission s ON h.workOrderId=s.workOrderId AND h.event='SUBMITTED_FOR_REVIEW'
    AND h.revision=s.revision AND h.actorId=s.submittedBy;
DROP TABLE saved_history;
DROP TABLE saved_evidence;
DROP TABLE saved_orders;

-- SQLite REPLACE may skip delete triggers. Reject collisions before replacement.
CREATE TRIGGER work_order_insert
BEFORE INSERT ON WorkOrder
WHEN EXISTS (SELECT 1 FROM WorkOrder WHERE id = NEW.id OR referenceNumber = NEW.referenceNumber)
  OR EXISTS (SELECT 1 FROM WorkOrderHistory WHERE referenceNumber = NEW.referenceNumber)
BEGIN
    SELECT RAISE(ABORT, 'Work order identity already issued');
END;

CREATE TRIGGER work_order_identity
BEFORE UPDATE ON WorkOrder
WHEN NEW.id IS NOT OLD.id OR NEW.referenceNumber IS NOT OLD.referenceNumber
  OR (OLD.firstPublishedAt IS NOT NULL AND NEW.firstPublishedAt IS NOT OLD.firstPublishedAt)
BEGIN
    SELECT RAISE(ABORT, 'Work order identity and first publication are permanent');
END;

CREATE TRIGGER work_order_delete
BEFORE DELETE ON WorkOrder
WHEN OLD.status <> 'DRAFT' OR OLD.firstPublishedAt IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'Only never-published drafts can be deleted');
END;


CREATE TRIGGER work_order_execution_insert
BEFORE INSERT ON WorkOrder WHEN NEW.executionStatus IS NOT NULL OR NEW.submissionNumber <> 0
BEGIN
    SELECT RAISE(ABORT, 'Execution must start on an existing assignment');
END;

CREATE TRIGGER work_order_execution_update
BEFORE UPDATE OF executionStatus, status, assignedToId, claimedAt, templateVersionId, enRouteAt,
    startedAt, draftSavedAt, submittedAt, responses, reviewerId, reviewerClaimedAt, completedAt, revision, title,
    instructions, targetAsset, location, latitude, longitude, dueDate, priority, updatedAt, updatedBy,
    id, referenceNumber, publishedAt, firstPublishedAt, createdAt, createdBy ON WorkOrder
WHEN (OLD.status = 'PUBLISHED' AND NEW.templateVersionId IS NOT OLD.templateVersionId)
  OR (OLD.assignedToId IS NOT NULL AND
      (NEW.assignedToId IS NOT OLD.assignedToId OR NEW.claimedAt IS NOT OLD.claimedAt))
  OR (NEW.executionStatus IS NOT NULL AND OLD.assignedToId IS NULL)
  OR (OLD.enRouteAt IS NOT NULL AND NEW.enRouteAt IS NOT OLD.enRouteAt)
  OR (OLD.startedAt IS NOT NULL AND
      (NEW.startedAt IS NOT OLD.startedAt OR NEW.enRouteAt IS NOT OLD.enRouteAt))
  OR (OLD.draftSavedAt IS NOT NULL AND
      (NEW.draftSavedAt IS NULL OR julianday(NEW.draftSavedAt) < julianday(OLD.draftSavedAt)))
  OR OLD.executionStatus = 'COMPLETED'
  OR (OLD.executionStatus IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED') AND
      (NEW.title IS NOT OLD.title OR NEW.instructions IS NOT OLD.instructions
       OR NEW.targetAsset IS NOT OLD.targetAsset OR NEW.location IS NOT OLD.location
       OR NEW.latitude IS NOT OLD.latitude OR NEW.longitude IS NOT OLD.longitude
       OR NEW.priority IS NOT OLD.priority OR NEW.dueDate IS NOT OLD.dueDate
       OR NEW.publishedAt IS NOT OLD.publishedAt OR NEW.createdAt IS NOT OLD.createdAt
       OR NEW.createdBy IS NOT OLD.createdBy))
  OR (OLD.reviewerId IS NOT NULL AND
      (NEW.reviewerId IS NOT OLD.reviewerId OR NEW.reviewerClaimedAt IS NOT OLD.reviewerClaimedAt))
  OR (OLD.executionStatus IN ('AWAITING_REVIEW','UNDER_REVIEW') AND
      (NEW.responses IS NOT OLD.responses OR NEW.submittedAt IS NOT OLD.submittedAt
       OR NEW.draftSavedAt IS NOT OLD.draftSavedAt))
  OR (NEW.executionStatus = 'AWAITING_REVIEW' AND OLD.executionStatus IS NOT 'IN_PROGRESS')
  OR (OLD.executionStatus = 'AWAITING_REVIEW' AND
      (NEW.executionStatus IS NOT 'UNDER_REVIEW' OR julianday(NEW.reviewerClaimedAt) >= julianday(OLD.submittedAt) IS NOT TRUE
       OR NOT EXISTS (SELECT 1 FROM User WHERE id=NEW.reviewerId AND role='REVIEWER' AND isActive=1)))
  OR (NEW.executionStatus = 'UNDER_REVIEW' AND coalesce(OLD.executionStatus,'') NOT IN
      ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED'))
  OR (OLD.executionStatus = 'REVISION_REQUESTED' AND
      (NEW.executionStatus NOT IN ('REVISION_REQUESTED','UNDER_REVIEW')
       OR (NEW.executionStatus='REVISION_REQUESTED' AND NEW.submittedAt IS NOT OLD.submittedAt)
       OR julianday(NEW.submittedAt) < julianday(OLD.submittedAt)))
  OR (NEW.executionStatus IN ('REVISION_REQUESTED','COMPLETED') AND NEW.executionStatus IS NOT OLD.executionStatus AND
      (OLD.executionStatus IS NOT 'UNDER_REVIEW' OR NOT EXISTS (
        SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrderReview r ON r.submissionId=s.id
        WHERE s.workOrderId=OLD.id AND s.number=OLD.submissionNumber AND r.finalizedAt IS NOT NULL
          AND ((NEW.executionStatus='COMPLETED' AND r.decision='APPROVE' AND NEW.completedAt=r.finalizedAt)
            OR (NEW.executionStatus='REVISION_REQUESTED' AND r.decision='REQUEST_REVISION')))))
  OR (OLD.executionStatus IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED') AND NEW.revision <> OLD.revision+1)
BEGIN
    SELECT RAISE(ABORT, 'Invalid execution transition or change to finalized work');
END;

-- A submission captures the authorized worker's current attachment set before sealing the attempt.
CREATE TRIGGER snapshot_submission AFTER UPDATE OF executionStatus ON WorkOrder
WHEN (OLD.executionStatus='IN_PROGRESS' AND NEW.executionStatus='AWAITING_REVIEW')
  OR (OLD.executionStatus='REVISION_REQUESTED' AND NEW.executionStatus='UNDER_REVIEW')
BEGIN
    INSERT INTO WorkOrderSubmission
    SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2)
    || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))), NEW.id,NEW.submissionNumber+1,NEW.templateVersionId,
        NEW.responses,NEW.assignedToId,NEW.submittedAt,NEW.revision;
    INSERT INTO WorkOrderSubmissionEvidence
    SELECT s.id,c.fieldId,c.evidenceId FROM WorkOrderSubmission s
    JOIN WorkOrderCurrentEvidence c ON c.workOrderId=s.workOrderId
    WHERE s.workOrderId=NEW.id AND s.number=NEW.submissionNumber+1;
    UPDATE WorkOrder SET submissionNumber=submissionNumber+1 WHERE id=NEW.id;
END;

CREATE TRIGGER submission_counter BEFORE UPDATE OF submissionNumber ON WorkOrder
WHEN NEW.submissionNumber <> OLD.submissionNumber+1 OR NOT EXISTS (
    SELECT 1 FROM WorkOrderSubmission WHERE workOrderId=NEW.id AND number=NEW.submissionNumber)
BEGIN
    SELECT RAISE(ABORT, 'Invalid submission number');
END;

CREATE TRIGGER submission_insert BEFORE INSERT ON WorkOrderSubmission
WHEN EXISTS (SELECT 1 FROM WorkOrderSubmission WHERE id=NEW.id OR
    (workOrderId=NEW.workOrderId AND (number=NEW.number OR revision=NEW.revision)))
  OR NOT EXISTS (SELECT 1 FROM WorkOrder WHERE id=NEW.workOrderId AND submissionNumber+1=NEW.number
    AND ((executionStatus='AWAITING_REVIEW' AND submissionNumber=0)
      OR (executionStatus='UNDER_REVIEW' AND submissionNumber>0)) AND assignedToId=NEW.submittedBy
    AND revision=NEW.revision AND submittedAt=NEW.submittedAt AND responses=NEW.responses
    AND templateVersionId=NEW.templateVersionId AND
    (submissionNumber=0 OR EXISTS (SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrderReview r ON r.submissionId=s.id
      WHERE s.workOrderId=NEW.workOrderId AND s.number=NEW.number-1 AND r.decision='REQUEST_REVISION'
        AND julianday(NEW.submittedAt)>=julianday(r.finalizedAt))))
BEGIN
    SELECT RAISE(ABORT, 'Invalid submission snapshot');
END;

CREATE TRIGGER submitted_file_insert BEFORE INSERT ON WorkOrderSubmissionEvidence
WHEN NOT EXISTS (
    SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrder w ON w.id=s.workOrderId
    JOIN WorkOrderCurrentEvidence c ON c.workOrderId=w.id
    WHERE s.id=NEW.submissionId AND s.number=w.submissionNumber+1
      AND c.fieldId=NEW.fieldId AND c.evidenceId=NEW.evidenceId)
BEGIN
    SELECT RAISE(ABORT, 'Invalid or sealed submission evidence');
END;

CREATE TRIGGER WorkOrderSubmission_UPDATE BEFORE UPDATE ON WorkOrderSubmission
BEGIN
    SELECT RAISE(ABORT, 'Submission history is immutable');
END;
CREATE TRIGGER WorkOrderSubmission_DELETE BEFORE DELETE ON WorkOrderSubmission
BEGIN
    SELECT RAISE(ABORT, 'Submission history is immutable');
END;
CREATE TRIGGER WorkOrderSubmissionEvidence_UPDATE BEFORE UPDATE ON WorkOrderSubmissionEvidence
BEGIN
    SELECT RAISE(ABORT, 'Submission history is immutable');
END;
CREATE TRIGGER WorkOrderSubmissionEvidence_DELETE BEFORE DELETE ON WorkOrderSubmissionEvidence
BEGIN
    SELECT RAISE(ABORT, 'Submission history is immutable');
END;

-- An upload becomes current immediately. Detach historical files before replacing them.
CREATE TRIGGER evidence_insert BEFORE INSERT ON WorkOrderEvidence
WHEN NOT EXISTS (SELECT 1 FROM WorkOrder WHERE id=NEW.workOrderId
    AND executionStatus IN ('IN_PROGRESS','REVISION_REQUESTED') AND assignedToId=NEW.uploadedBy)
  OR EXISTS (SELECT 1 FROM WorkOrderEvidence WHERE id=NEW.id)
BEGIN
    SELECT RAISE(ABORT, 'Evidence requires an active assignment and unused identity');
END;
CREATE TRIGGER evidence_attach AFTER INSERT ON WorkOrderEvidence
BEGIN
    INSERT INTO WorkOrderCurrentEvidence VALUES(NEW.workOrderId,NEW.fieldId,NEW.id);
END;
CREATE TRIGGER current_file_insert BEFORE INSERT ON WorkOrderCurrentEvidence
WHEN NOT EXISTS (SELECT 1 FROM WorkOrderEvidence e JOIN WorkOrder w ON e.workOrderId=w.id
    WHERE e.id=NEW.evidenceId AND w.id=NEW.workOrderId AND e.fieldId=NEW.fieldId
      AND w.executionStatus IN ('IN_PROGRESS','REVISION_REQUESTED'))
  OR EXISTS (SELECT 1 FROM WorkOrderCurrentEvidence WHERE workOrderId=NEW.workOrderId AND fieldId=NEW.fieldId)
BEGIN
    SELECT RAISE(ABORT, 'Invalid current evidence');
END;
CREATE TRIGGER current_file_update BEFORE UPDATE ON WorkOrderCurrentEvidence
BEGIN
    SELECT RAISE(ABORT, 'Detach before replacing current evidence');
END;
CREATE TRIGGER current_file_delete BEFORE DELETE ON WorkOrderCurrentEvidence
WHEN NOT EXISTS (SELECT 1 FROM WorkOrder WHERE id=OLD.workOrderId AND executionStatus IN ('IN_PROGRESS','REVISION_REQUESTED'))
BEGIN
    SELECT RAISE(ABORT, 'Submitted evidence cannot be detached');
END;
CREATE TRIGGER evidence_update BEFORE UPDATE ON WorkOrderEvidence
BEGIN
    SELECT RAISE(ABORT, 'Evidence metadata is immutable');
END;

CREATE TRIGGER evidence_delete BEFORE DELETE ON WorkOrderEvidence
WHEN NOT EXISTS (SELECT 1 FROM WorkOrder WHERE id = OLD.workOrderId AND executionStatus IN ('IN_PROGRESS','REVISION_REQUESTED'))
BEGIN
    SELECT RAISE(ABORT, 'Submitted evidence cannot be removed');
END;


CREATE TRIGGER review_insert BEFORE INSERT ON WorkOrderReview
WHEN EXISTS (SELECT 1 FROM WorkOrderReview WHERE id=NEW.id OR submissionId=NEW.submissionId)
  OR NOT EXISTS (
    SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrder w ON w.id=s.workOrderId
    JOIN User u ON u.id=w.reviewerId
    WHERE s.id=NEW.submissionId AND w.submissionNumber=s.number AND w.executionStatus='UNDER_REVIEW'
      AND w.reviewerId=NEW.reviewerId AND u.role='REVIEWER' AND u.isActive=1
      AND (NEW.finalizedAt IS NULL OR julianday(NEW.finalizedAt)>=julianday(s.submittedAt)
        AND julianday(NEW.finalizedAt)>=julianday(w.reviewerClaimedAt)))
  OR EXISTS (SELECT 1 FROM json_each(NEW.fieldComments) c WHERE c.type <> 'text'
      OR length(c.value)>2000 OR NOT EXISTS (
        SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrderTemplateVersion v ON v.id=s.templateVersionId,
          json_each(v.definition,'$.fields') f
        WHERE s.id=NEW.submissionId AND json_extract(f.value,'$.id')=c.key))
BEGIN
    SELECT RAISE(ABORT, 'Invalid review or finalized attempt');
END;
CREATE TRIGGER review_update BEFORE UPDATE ON WorkOrderReview
WHEN OLD.finalizedAt IS NOT NULL OR NEW.id<>OLD.id OR NEW.submissionId<>OLD.submissionId
  OR NEW.reviewerId<>OLD.reviewerId OR NEW.createdAt<>OLD.createdAt
  OR NOT EXISTS (
    SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrder w ON w.id=s.workOrderId
    JOIN User u ON u.id=w.reviewerId
    WHERE s.id=NEW.submissionId AND w.submissionNumber=s.number AND w.executionStatus='UNDER_REVIEW'
      AND w.reviewerId=NEW.reviewerId AND u.role='REVIEWER' AND u.isActive=1
      AND (NEW.finalizedAt IS NULL OR julianday(NEW.finalizedAt)>=julianday(s.submittedAt)
        AND julianday(NEW.finalizedAt)>=julianday(w.reviewerClaimedAt)))
  OR EXISTS (SELECT 1 FROM json_each(NEW.fieldComments) c WHERE c.type <> 'text'
      OR length(c.value)>2000 OR NOT EXISTS (
        SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrderTemplateVersion v ON v.id=s.templateVersionId,
          json_each(v.definition,'$.fields') f
        WHERE s.id=NEW.submissionId AND json_extract(f.value,'$.id')=c.key))
BEGIN
    SELECT RAISE(ABORT, 'Invalid review or finalized attempt');
END;
CREATE TRIGGER review_delete BEFORE DELETE ON WorkOrderReview
BEGIN
    SELECT RAISE(ABORT, 'Reviews cannot be deleted');
END;

CREATE TRIGGER submission_history AFTER INSERT ON WorkOrderHistory
WHEN NEW.event IN ('SUBMITTED_FOR_REVIEW','RESUBMITTED_FOR_REVIEW') AND NEW.submissionId IS NULL
BEGIN
    UPDATE WorkOrderHistory SET submissionId=(
        SELECT id FROM WorkOrderSubmission WHERE workOrderId=NEW.workOrderId AND revision=NEW.revision
    ) WHERE id=NEW.id;
END;

CREATE TRIGGER history_submission_scope BEFORE INSERT ON WorkOrderHistory
WHEN NEW.submissionId IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM WorkOrderSubmission WHERE id=NEW.submissionId AND workOrderId=NEW.workOrderId)
BEGIN
    SELECT RAISE(ABORT, 'Submission does not belong to this work order');
END;

COMMIT;
