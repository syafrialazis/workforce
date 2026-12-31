-- Preserve all dependent rows before rebuilding SQLite CHECK constraints.
BEGIN IMMEDIATE;
CREATE TEMP TABLE saved_WorkOrderHistory AS SELECT * FROM WorkOrderHistory;
CREATE TEMP TABLE saved_WorkOrderAssignmentRequest AS SELECT * FROM WorkOrderAssignmentRequest;
CREATE TEMP TABLE saved_WorkOrderAssignment AS SELECT * FROM WorkOrderAssignment;
CREATE TEMP TABLE saved_WorkOrderReview AS SELECT * FROM WorkOrderReview;
CREATE TEMP TABLE saved_WorkOrderSubmissionEvidence AS SELECT * FROM WorkOrderSubmissionEvidence;
CREATE TEMP TABLE saved_WorkOrderSubmission AS SELECT * FROM WorkOrderSubmission;
CREATE TEMP TABLE saved_WorkOrderCurrentEvidence AS SELECT * FROM WorkOrderCurrentEvidence;
CREATE TEMP TABLE saved_WorkOrderEvidence AS SELECT * FROM WorkOrderEvidence;
CREATE TEMP TABLE saved_WorkOrder AS SELECT * FROM WorkOrder;
DROP TABLE WorkOrderHistory;
DROP TABLE WorkOrderAssignmentRequest;
DROP TABLE WorkOrderAssignment;
DROP TABLE WorkOrderReview;
DROP TABLE WorkOrderSubmissionEvidence;
DROP TABLE WorkOrderSubmission;
DROP TABLE WorkOrderCurrentEvidence;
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
        (responses IS NULL OR (json_valid(responses) AND json_type(responses)='object'
            AND length(CAST(responses AS BLOB)) <= 524288))
        AND (draftSavedAt IS NULL OR (responses IS NOT NULL AND status='PUBLISHED'))
        AND (assignedToId IS NOT NULL OR (startedAt IS NULL AND enRouteAt IS NULL))
        AND (enRouteAt IS NULL OR julianday(enRouteAt)>=julianday(claimedAt) IS TRUE)
        AND (startedAt IS NULL OR julianday(startedAt)>=julianday(coalesce(enRouteAt,claimedAt)) IS TRUE)
        AND CASE
          WHEN executionStatus IS NULL THEN startedAt IS NULL AND enRouteAt IS NULL
          WHEN executionStatus='EN_ROUTE' THEN startedAt IS NULL AND enRouteAt IS NOT NULL
          WHEN executionStatus='IN_PROGRESS' THEN startedAt IS NOT NULL
          ELSE executionStatus IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED','COMPLETED')
        END
        AND CASE WHEN executionStatus IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED','COMPLETED')
          THEN status='PUBLISHED' AND submittedAt IS NOT NULL AND responses IS NOT NULL
          ELSE submittedAt IS NULL AND (responses IS NULL)=(draftSavedAt IS NULL)
        END
    ),
    reviewerId TEXT REFERENCES User(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    reviewerClaimedAt DATETIME,
    completedAt DATETIME,
    submissionNumber INTEGER NOT NULL DEFAULT 0 CHECK(typeof(submissionNumber)='integer' AND submissionNumber >= 0),
    draftSavedById TEXT REFERENCES User(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CHECK (draftSavedById IS NULL OR draftSavedAt IS NOT NULL),
    CHECK (executionStatus IS 'REVISION_REQUESTED' OR (reviewerId IS NOT NULL) = (executionStatus IS 'UNDER_REVIEW' OR executionStatus IS 'COMPLETED')),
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
    draftSavedById TEXT REFERENCES User(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    finalizedById TEXT REFERENCES User(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CHECK ((draftSavedAt IS NULL)=(draftSavedById IS NULL)),
    CHECK ((finalizedAt IS NULL)=(finalizedById IS NULL)),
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
    "event" TEXT NOT NULL CHECK ("event" IN ('CANCELLED','CREATED','UPDATED','TEMPLATE_CHANGED','PUBLISHED','UNPUBLISHED','DELETED','CLAIMED','WORKLOAD_THRESHOLD_EXCEEDED',
        'EN_ROUTE','WORK_STARTED','RESPONSES_SAVED','EVIDENCE_ADDED','EVIDENCE_REPLACED','EVIDENCE_REMOVED','SUBMITTED_FOR_REVIEW','REVIEW_CLAIMED','REVIEW_DRAFT_SAVED','REVISION_REQUESTED','RESUBMITTED_FOR_REVIEW','REVIEW_APPROVED',
        'ASSIGNMENT_REQUESTED','ASSIGNMENT_REQUEST_WITHDRAWN','ASSIGNMENT_REQUEST_APPROVED','ASSIGNMENT_REQUEST_REJECTED','ASSIGNMENT_REQUEST_INVALIDATED','ASSIGNMENT_RELEASED','ASSIGNMENT_REASSIGNED')),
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
    assignmentId TEXT REFERENCES WorkOrderAssignment(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    assignmentRequestId TEXT REFERENCES WorkOrderAssignmentRequest(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    assignmentReason TEXT,
    administrativeReason TEXT,
    administrativeDetails JSONB,
    CHECK (event <> 'CANCELLED' OR (length(trim(coalesce(administrativeReason,''))) BETWEEN 1 AND 2000 AND administrativeDetails IS NOT NULL AND json_valid(administrativeDetails))),
    CHECK (event NOT GLOB 'ASSIGNMENT_*' OR assignmentId IS NOT NULL),
    CHECK (event NOT GLOB 'ASSIGNMENT_REQUEST*' OR assignmentRequestId IS NOT NULL),
    CHECK (event NOT IN ('ASSIGNMENT_RELEASED','ASSIGNMENT_REASSIGNED') OR length(trim(coalesce(assignmentReason,''))) BETWEEN 1 AND 2000),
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

CREATE TABLE "WorkOrderAssignment" (
    "endedById" TEXT,
    "assignedById" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "id" TEXT NOT NULL PRIMARY KEY,
    "workOrderId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "assignedAt" DATETIME NOT NULL,
    "endedAt" DATETIME,
    "endReason" TEXT,
    "enRouteAt" DATETIME,
    "startedAt" DATETIME,
    CHECK (role IN ('WORKER','REVIEWER')),
    CHECK (role='WORKER' OR (enRouteAt IS NULL AND startedAt IS NULL)),
    CHECK (endReason IN ('RELEASED','REASSIGNED','COMPLETED','CANCELLED')),
    CHECK ((endedAt IS NULL)=(endReason IS NULL) AND (endedAt IS NULL)=(endedById IS NULL)),
    CHECK (endedAt IS NULL OR julianday(endedAt)>=julianday(coalesce(startedAt,enRouteAt,assignedAt)) IS TRUE),
    CONSTRAINT "WorkOrderAssignment_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderAssignment_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderAssignment_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE "WorkOrderAssignmentRequest" (
    "replacementId" TEXT,
    "resolvedById" TEXT,
    "nominatedUserId" TEXT,
    "requestedById" TEXT NOT NULL,
    "id" TEXT NOT NULL PRIMARY KEY,
    "workOrderId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "requestedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME,
    "resolutionReason" TEXT,
    "creationRequestId" TEXT NOT NULL,
    CHECK (role IN ('WORKER','REVIEWER') AND type IN ('RELEASE','REASSIGNMENT')),
    CHECK (status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN','INVALIDATED')),
    CHECK (length(trim(reason,char(9,10,13,32)))>0 AND length(reason)<=2000),
    CHECK (nominatedUserId IS NULL OR (type='REASSIGNMENT' AND nominatedUserId<>requestedById)),
    CHECK ((replacementId IS NOT NULL)=(status='APPROVED' AND type='REASSIGNMENT')),
    CHECK (replacementId IS NULL OR replacementId<>requestedById),
    CHECK ((status='PENDING')=(resolvedAt IS NULL) AND (resolvedAt IS NULL)=(resolvedById IS NULL)
        AND (resolvedAt IS NULL)=(resolutionReason IS NULL)),
    CHECK (resolvedAt IS NULL OR (julianday(resolvedAt)>=julianday(requestedAt) IS TRUE
        AND length(trim(resolutionReason,char(9,10,13,32)))>0 AND length(resolutionReason)<=2000)),
    CONSTRAINT "WorkOrderAssignmentRequest_replacementId_fkey" FOREIGN KEY ("replacementId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderAssignmentRequest_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderAssignmentRequest_nominatedUserId_fkey" FOREIGN KEY ("nominatedUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderAssignmentRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderAssignmentRequest_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderAssignmentRequest_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "WorkOrderAssignment" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "WorkOrderAssignment_workOrderId_role_assignedAt_idx" ON "WorkOrderAssignment"("workOrderId", "role", "assignedAt");

CREATE INDEX "WorkOrderAssignmentRequest_requestedById_requestedAt_idx" ON "WorkOrderAssignmentRequest"("requestedById", "requestedAt");

CREATE INDEX "WorkOrderAssignmentRequest_status_requestedAt_idx" ON "WorkOrderAssignmentRequest"("status", "requestedAt");

CREATE INDEX "WorkOrderAssignmentRequest_workOrderId_role_status_idx" ON "WorkOrderAssignmentRequest"("workOrderId", "role", "status");

CREATE INDEX "WorkOrderAssignmentRequest_assignmentId_idx" ON "WorkOrderAssignmentRequest"("assignmentId");

CREATE UNIQUE INDEX "WorkOrderAssignmentRequest_requestedById_creationRequestId_key" ON "WorkOrderAssignmentRequest"("requestedById", "creationRequestId");


CREATE UNIQUE INDEX assignment_open ON WorkOrderAssignment(workOrderId,role) WHERE endedAt IS NULL;
CREATE UNIQUE INDEX request_pending ON WorkOrderAssignmentRequest(workOrderId,role) WHERE status='PENDING';

CREATE INDEX WorkOrderAssignment_userId_endedAt_idx ON WorkOrderAssignment(userId,endedAt);
INSERT INTO WorkOrder SELECT * FROM saved_WorkOrder;
DROP TABLE saved_WorkOrder;
INSERT INTO WorkOrderEvidence SELECT * FROM saved_WorkOrderEvidence;
DROP TABLE saved_WorkOrderEvidence;
INSERT INTO WorkOrderCurrentEvidence SELECT * FROM saved_WorkOrderCurrentEvidence;
DROP TABLE saved_WorkOrderCurrentEvidence;
INSERT INTO WorkOrderSubmission SELECT * FROM saved_WorkOrderSubmission;
DROP TABLE saved_WorkOrderSubmission;
INSERT INTO WorkOrderSubmissionEvidence SELECT * FROM saved_WorkOrderSubmissionEvidence;
DROP TABLE saved_WorkOrderSubmissionEvidence;
INSERT INTO WorkOrderReview SELECT * FROM saved_WorkOrderReview;
DROP TABLE saved_WorkOrderReview;
INSERT INTO WorkOrderAssignment SELECT * FROM saved_WorkOrderAssignment;
DROP TABLE saved_WorkOrderAssignment;
INSERT INTO WorkOrderAssignmentRequest SELECT * FROM saved_WorkOrderAssignmentRequest;
DROP TABLE saved_WorkOrderAssignmentRequest;
INSERT INTO WorkOrderHistory SELECT *,NULL,NULL FROM saved_WorkOrderHistory;
DROP TABLE saved_WorkOrderHistory;
ALTER TABLE WorkOrder ADD COLUMN cancelledAt DATETIME CHECK(cancelledAt IS NULL OR (status='PUBLISHED' AND completedAt IS NULL AND julianday(cancelledAt) IS NOT NULL));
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
    OR NEW.responses IS NOT NULL OR NEW.draftSavedAt IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'Execution must start on an existing assignment');
END;

-- Assignment changes cannot double as submission, draft or decision writes.
CREATE TRIGGER assignment_change BEFORE UPDATE ON WorkOrder
WHEN OLD.assignedToId IS NOT NEW.assignedToId OR OLD.reviewerId IS NOT NEW.reviewerId
BEGIN
    SELECT RAISE(ABORT,'Invalid assignment change') WHERE
        (OLD.assignedToId IS NOT NEW.assignedToId AND OLD.reviewerId IS NOT NEW.reviewerId)
        OR NEW.responses IS NOT OLD.responses OR NEW.draftSavedAt IS NOT OLD.draftSavedAt
        OR NEW.draftSavedById IS NOT OLD.draftSavedById OR NEW.submittedAt IS NOT OLD.submittedAt
        OR NEW.submissionNumber<>OLD.submissionNumber
        OR ((OLD.assignedToId IS NOT NULL AND OLD.assignedToId IS NOT NEW.assignedToId
          OR OLD.reviewerId IS NOT NULL AND OLD.reviewerId IS NOT NEW.reviewerId)
          AND (NEW.revision<>OLD.revision+1 OR NOT EXISTS
            (SELECT 1 FROM User WHERE id=NEW.updatedBy AND role='ADMIN' AND isActive=1)));
    SELECT RAISE(ABORT,'Invalid worker handover') WHERE OLD.assignedToId IS NOT NEW.assignedToId AND (
        NEW.startedAt IS NOT NULL OR NEW.enRouteAt IS NOT NULL
        OR NEW.executionStatus IS NOT CASE WHEN OLD.executionStatus IN ('EN_ROUTE','IN_PROGRESS')
            THEN NULL ELSE OLD.executionStatus END
        OR (NEW.assignedToId IS NOT NULL AND NOT EXISTS
            (SELECT 1 FROM User WHERE id=NEW.assignedToId AND role='WORKER' AND isActive=1)));
    SELECT RAISE(ABORT,'Invalid reviewer handover') WHERE OLD.reviewerId IS NOT NEW.reviewerId AND (
        OLD.executionStatus IS NULL OR OLD.executionStatus NOT IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED')
        OR NEW.executionStatus IS NOT CASE WHEN OLD.executionStatus='REVISION_REQUESTED' THEN 'REVISION_REQUESTED'
            WHEN NEW.reviewerId IS NULL THEN 'AWAITING_REVIEW' ELSE 'UNDER_REVIEW' END
        OR (NEW.reviewerId IS NOT NULL AND (julianday(NEW.reviewerClaimedAt)>=julianday(OLD.submittedAt) IS NOT TRUE
            OR NOT EXISTS (SELECT 1 FROM User WHERE id=NEW.reviewerId AND role='REVIEWER' AND isActive=1))));
END;

CREATE TRIGGER work_order_execution_update
BEFORE UPDATE OF draftSavedById, executionStatus, status, assignedToId, claimedAt, templateVersionId, enRouteAt,
    startedAt, draftSavedAt, submittedAt, responses, reviewerId, reviewerClaimedAt, completedAt, revision, title,
    instructions, targetAsset, location, latitude, longitude, dueDate, priority, updatedAt, updatedBy,
    id, referenceNumber, publishedAt, firstPublishedAt, createdAt, createdBy ON WorkOrder
WHEN NEW.cancelledAt IS NULL AND ((OLD.status='PUBLISHED' AND NEW.templateVersionId IS NOT OLD.templateVersionId)
  OR ((NEW.executionStatus IS NULL OR NEW.executionStatus='EN_ROUTE') AND (NEW.responses IS NOT OLD.responses
        OR NEW.draftSavedAt IS NOT OLD.draftSavedAt OR NEW.draftSavedById IS NOT OLD.draftSavedById))
  OR (NEW.draftSavedById IS NOT OLD.draftSavedById AND NEW.draftSavedById IS NOT NEW.assignedToId)
  OR (OLD.executionStatus IS 'IN_PROGRESS' AND NEW.executionStatus IS 'AWAITING_REVIEW'
      AND julianday(NEW.submittedAt)>=julianday(OLD.startedAt) IS NOT TRUE)
  OR (OLD.submittedAt IS NOT NULL AND NEW.assignedToId IS OLD.assignedToId
      AND (NEW.startedAt IS NOT OLD.startedAt OR NEW.enRouteAt IS NOT OLD.enRouteAt))
  OR (OLD.assignedToId IS NEW.assignedToId AND (NEW.claimedAt IS NOT OLD.claimedAt
      OR (OLD.enRouteAt IS NOT NULL AND NEW.enRouteAt IS NOT OLD.enRouteAt)
      OR (OLD.startedAt IS NOT NULL AND (NEW.startedAt IS NOT OLD.startedAt OR NEW.enRouteAt IS NOT OLD.enRouteAt))))
  OR (OLD.reviewerId IS NEW.reviewerId AND OLD.reviewerClaimedAt IS NOT NEW.reviewerClaimedAt)
  OR (NEW.draftSavedAt IS NOT OLD.draftSavedAt AND (NEW.assignedToId IS NULL
      OR julianday(NEW.draftSavedAt)>=julianday(coalesce(NEW.startedAt,NEW.claimedAt)) IS NOT TRUE))
  OR (NEW.submittedAt IS NOT OLD.submittedAt AND (NEW.assignedToId IS NULL
      OR julianday(NEW.submittedAt)>=julianday(coalesce(NEW.draftSavedAt,NEW.claimedAt)) IS NOT TRUE))
  OR (NEW.executionStatus IS 'AWAITING_REVIEW' AND OLD.executionStatus IS NOT 'IN_PROGRESS'
      AND OLD.executionStatus IS NOT 'REVISION_REQUESTED' AND OLD.reviewerId IS NEW.reviewerId
      AND OLD.assignedToId IS NEW.assignedToId)
  OR (OLD.executionStatus IS 'AWAITING_REVIEW' AND NEW.executionStatus IS NOT 'UNDER_REVIEW'
      AND OLD.assignedToId IS NEW.assignedToId)
  OR (OLD.executionStatus IS 'UNDER_REVIEW' AND NEW.executionStatus IS 'AWAITING_REVIEW' AND NEW.reviewerId IS NOT NULL)
  OR (OLD.executionStatus IS 'REVISION_REQUESTED' AND (NEW.executionStatus IS NULL
      OR (OLD.assignedToId IS NULL AND NEW.assignedToId IS NULL AND
          (NEW.responses IS NOT OLD.responses OR NEW.draftSavedAt IS NOT OLD.draftSavedAt OR NEW.submittedAt IS NOT OLD.submittedAt))))
  OR (OLD.draftSavedAt IS NOT NULL AND
      (NEW.draftSavedAt IS NULL OR julianday(NEW.draftSavedAt) < julianday(OLD.draftSavedAt)))
  OR OLD.executionStatus = 'COMPLETED'
  OR (EXISTS (SELECT 1 FROM WorkOrderAssignment WHERE workOrderId=OLD.id) AND
      (NEW.status<>OLD.status OR NEW.title IS NOT OLD.title OR NEW.instructions IS NOT OLD.instructions
       OR NEW.targetAsset IS NOT OLD.targetAsset OR NEW.location IS NOT OLD.location
       OR NEW.latitude IS NOT OLD.latitude OR NEW.longitude IS NOT OLD.longitude
       OR NEW.priority IS NOT OLD.priority OR NEW.dueDate IS NOT OLD.dueDate
       OR NEW.publishedAt IS NOT OLD.publishedAt OR NEW.createdAt IS NOT OLD.createdAt
       OR NEW.createdBy IS NOT OLD.createdBy))
  OR (OLD.executionStatus IN ('AWAITING_REVIEW','UNDER_REVIEW') AND
      (NEW.responses IS NOT OLD.responses OR NEW.submittedAt IS NOT OLD.submittedAt
       OR NEW.draftSavedAt IS NOT OLD.draftSavedAt))
  OR (NEW.executionStatus = 'UNDER_REVIEW' AND coalesce(OLD.executionStatus,'') NOT IN
      ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED'))
  OR (OLD.executionStatus = 'REVISION_REQUESTED' AND
      (NEW.executionStatus NOT IN ('REVISION_REQUESTED','UNDER_REVIEW','AWAITING_REVIEW')
       OR (NEW.executionStatus='REVISION_REQUESTED' AND NEW.submittedAt IS NOT OLD.submittedAt)
       OR julianday(NEW.submittedAt) < julianday(OLD.submittedAt)))
  OR (NEW.executionStatus IN ('REVISION_REQUESTED','COMPLETED') AND NEW.executionStatus IS NOT OLD.executionStatus AND
      (OLD.executionStatus IS NOT 'UNDER_REVIEW' OR NOT EXISTS (
        SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrderReview r ON r.submissionId=s.id
        WHERE s.workOrderId=OLD.id AND s.number=OLD.submissionNumber AND r.finalizedAt IS NOT NULL
          AND ((NEW.executionStatus='COMPLETED' AND r.decision='APPROVE' AND NEW.completedAt=r.finalizedAt)
            OR (NEW.executionStatus='REVISION_REQUESTED' AND r.decision='REQUEST_REVISION')))))
  OR (OLD.executionStatus IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED') AND NEW.revision <> OLD.revision+1))
BEGIN
    SELECT RAISE(ABORT, 'Invalid execution transition or change to finalized work');
END;

-- A submission captures the authorized worker's current attachment set before sealing the attempt.
CREATE TRIGGER snapshot_submission AFTER UPDATE OF executionStatus ON WorkOrder
WHEN (OLD.executionStatus='IN_PROGRESS' AND NEW.executionStatus='AWAITING_REVIEW')
  OR (OLD.executionStatus='REVISION_REQUESTED' AND NEW.executionStatus IN ('UNDER_REVIEW','AWAITING_REVIEW'))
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
    AND ((executionStatus='AWAITING_REVIEW')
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
WHEN NEW.reviewerId<>coalesce(NEW.finalizedById,NEW.draftSavedById) OR EXISTS (SELECT 1 FROM WorkOrderReview WHERE id=NEW.id OR submissionId=NEW.submissionId)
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
  OR (NEW.finalizedAt IS NOT NULL AND (NEW.draftSavedById IS NOT OLD.draftSavedById
      OR NEW.draftSavedAt IS NOT OLD.draftSavedAt))
  OR NEW.reviewerId<>OLD.reviewerId OR NEW.createdAt<>OLD.createdAt
  OR NOT EXISTS (
    SELECT 1 FROM WorkOrderSubmission s JOIN WorkOrder w ON w.id=s.workOrderId
    JOIN User u ON u.id=w.reviewerId
    WHERE s.id=NEW.submissionId AND w.submissionNumber=s.number AND w.executionStatus='UNDER_REVIEW'
      AND w.reviewerId=coalesce(NEW.finalizedById,NEW.draftSavedById) AND u.role='REVIEWER' AND u.isActive=1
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


-- Existing claims and completions also maintain periods, even before transfer UI ships.
CREATE TRIGGER assignment_initial AFTER INSERT ON WorkOrder WHEN NEW.assignedToId IS NOT NULL
BEGIN
    INSERT INTO WorkOrderAssignment(id,workOrderId,role,userId,assignedAt,assignedById)
    VALUES (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2)
    || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))),NEW.id,'WORKER',NEW.assignedToId,NEW.claimedAt,NEW.assignedToId);
END;

CREATE TRIGGER assignment_period AFTER UPDATE OF assignedToId,reviewerId,enRouteAt,startedAt,completedAt ON WorkOrder
BEGIN
    UPDATE WorkOrderAssignment SET endedAt=coalesce(NEW.completedAt,NEW.updatedAt),
        endedById=coalesce(CASE WHEN NEW.completedAt IS NOT NULL THEN NEW.reviewerId END,NEW.updatedBy),
        endReason=CASE WHEN NEW.completedAt IS NOT NULL THEN 'COMPLETED'
            WHEN (CASE role WHEN 'WORKER' THEN NEW.assignedToId ELSE NEW.reviewerId END) IS NULL
            THEN 'RELEASED' ELSE 'REASSIGNED' END
    WHERE workOrderId=NEW.id AND endedAt IS NULL AND (NEW.completedAt IS NOT NULL
        OR (role='WORKER' AND OLD.assignedToId IS NOT NEW.assignedToId)
        OR (role='REVIEWER' AND OLD.reviewerId IS NOT NEW.reviewerId));
    UPDATE WorkOrderAssignment SET enRouteAt=NEW.enRouteAt,startedAt=NEW.startedAt
    WHERE workOrderId=NEW.id AND endedAt IS NULL AND role='WORKER'
        AND (enRouteAt IS NOT NEW.enRouteAt OR startedAt IS NOT NEW.startedAt);
    INSERT INTO WorkOrderAssignment(id,workOrderId,role,userId,assignedAt,assignedById)
    SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2)
    || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))),NEW.id,'WORKER',NEW.assignedToId,NEW.claimedAt,
        CASE WHEN OLD.assignedToId IS NULL THEN NEW.assignedToId ELSE NEW.updatedBy END
    WHERE NEW.assignedToId IS NOT NULL AND OLD.assignedToId IS NOT NEW.assignedToId;
    INSERT INTO WorkOrderAssignment(id,workOrderId,role,userId,assignedAt,assignedById)
    SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2)
    || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))),NEW.id,'REVIEWER',NEW.reviewerId,NEW.reviewerClaimedAt,
        CASE WHEN OLD.reviewerId IS NULL THEN NEW.reviewerId ELSE NEW.updatedBy END
    WHERE NEW.reviewerId IS NOT NULL AND OLD.reviewerId IS NOT NEW.reviewerId;
END;

CREATE TRIGGER assignment_insert BEFORE INSERT ON WorkOrderAssignment
WHEN EXISTS (SELECT 1 FROM WorkOrderAssignment WHERE id=NEW.id OR
    (workOrderId=NEW.workOrderId AND role=NEW.role AND endedAt IS NULL))
  OR NEW.endedAt IS NOT NULL OR NOT EXISTS (SELECT 1 FROM WorkOrder WHERE id=NEW.workOrderId
    AND completedAt IS NULL AND ((NEW.role='WORKER' AND assignedToId=NEW.userId AND claimedAt=NEW.assignedAt)
    OR (NEW.role='REVIEWER' AND reviewerId=NEW.userId AND reviewerClaimedAt=NEW.assignedAt)))
BEGIN SELECT RAISE(ABORT,'Invalid assignment period'); END;

CREATE TRIGGER assignment_update BEFORE UPDATE ON WorkOrderAssignment
WHEN OLD.endedAt IS NOT NULL OR NEW.id<>OLD.id OR NEW.workOrderId<>OLD.workOrderId
  OR NEW.role<>OLD.role OR NEW.userId<>OLD.userId OR NEW.assignedAt<>OLD.assignedAt
  OR NEW.assignedById<>OLD.assignedById
  OR (NEW.endedAt IS NOT NULL AND (NEW.enRouteAt IS NOT OLD.enRouteAt OR NEW.startedAt IS NOT OLD.startedAt))
  OR NOT EXISTS (SELECT 1 FROM WorkOrder WHERE id=OLD.workOrderId AND
    CASE WHEN NEW.endedAt IS NOT NULL THEN (cancelledAt IS NOT NULL AND NEW.endReason='CANCELLED' AND NEW.endedAt=cancelledAt AND NEW.endedById=updatedBy) OR completedAt IS NOT NULL OR
        (CASE OLD.role WHEN 'WORKER' THEN assignedToId ELSE reviewerId END) IS NOT OLD.userId
    ELSE OLD.role='WORKER' AND assignedToId=OLD.userId AND enRouteAt IS NEW.enRouteAt AND startedAt IS NEW.startedAt END)
BEGIN SELECT RAISE(ABORT,'Invalid assignment update'); END;

CREATE TRIGGER assignment_delete BEFORE DELETE ON WorkOrderAssignment
BEGIN SELECT RAISE(ABORT,'Assignment history is permanent'); END;

CREATE TRIGGER request_insert BEFORE INSERT ON WorkOrderAssignmentRequest
WHEN NEW.status<>'PENDING' OR EXISTS (SELECT 1 FROM WorkOrderAssignmentRequest WHERE id=NEW.id
    OR (requestedById=NEW.requestedById AND creationRequestId=NEW.creationRequestId)
    OR (workOrderId=NEW.workOrderId AND role=NEW.role AND status='PENDING'))
  OR NOT EXISTS (SELECT 1 FROM WorkOrderAssignment a JOIN User u ON u.id=a.userId
    WHERE a.id=NEW.assignmentId AND a.workOrderId=NEW.workOrderId AND a.role=NEW.role
    AND a.userId=NEW.requestedById AND a.endedAt IS NULL AND u.isActive=1 AND u.role=a.role
    AND julianday(NEW.requestedAt)>=julianday(a.assignedAt))
BEGIN SELECT RAISE(ABORT,'Invalid or duplicate assignment request'); END;

CREATE TRIGGER request_update BEFORE UPDATE ON WorkOrderAssignmentRequest
WHEN OLD.status<>'PENDING' OR NEW.status='PENDING' OR NEW.id<>OLD.id OR NEW.workOrderId<>OLD.workOrderId
  OR NEW.assignmentId<>OLD.assignmentId OR NEW.role<>OLD.role OR NEW.type<>OLD.type
  OR NEW.requestedById<>OLD.requestedById OR NEW.requestedAt<>OLD.requestedAt OR NEW.reason<>OLD.reason
  OR NEW.creationRequestId<>OLD.creationRequestId OR NEW.nominatedUserId IS NOT OLD.nominatedUserId
  OR (NEW.status='WITHDRAWN' AND NEW.resolvedById<>OLD.requestedById)
  OR (NEW.status IN ('APPROVED','REJECTED') AND NOT EXISTS
      (SELECT 1 FROM User WHERE id=NEW.resolvedById AND role='ADMIN' AND isActive=1))
  OR (NEW.status<>'INVALIDATED' AND EXISTS
      (SELECT 1 FROM WorkOrderAssignment WHERE id=OLD.assignmentId AND endedAt IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'Invalid request resolution'); END;

CREATE TRIGGER request_delete BEFORE DELETE ON WorkOrderAssignmentRequest
BEGIN SELECT RAISE(ABORT,'Request history is permanent'); END;

CREATE TRIGGER history_assignment_scope BEFORE INSERT ON WorkOrderHistory
WHEN (NEW.assignmentId IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM WorkOrderAssignment WHERE id=NEW.assignmentId AND workOrderId=NEW.workOrderId))
  OR (NEW.assignmentRequestId IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM WorkOrderAssignmentRequest WHERE id=NEW.assignmentRequestId AND assignmentId=NEW.assignmentId))
BEGIN SELECT RAISE(ABORT,'Invalid assignment history link'); END;

CREATE TRIGGER cancellation_insert BEFORE INSERT ON WorkOrder WHEN NEW.cancelledAt IS NOT NULL
BEGIN SELECT RAISE(ABORT,'Cannot create cancelled work'); END;

CREATE TRIGGER cancellation_guard BEFORE UPDATE ON WorkOrder
WHEN OLD.cancelledAt IS NOT NULL OR (NEW.cancelledAt IS NOT NULL AND (
    OLD.status <> 'PUBLISHED' OR OLD.completedAt IS NOT NULL OR NEW.revision <> OLD.revision+1
    OR NOT EXISTS(SELECT 1 FROM User WHERE id=NEW.updatedBy AND role='ADMIN' AND isActive=1)
    OR NEW.id IS NOT OLD.id
    OR NEW.referenceNumber IS NOT OLD.referenceNumber
    OR NEW.title IS NOT OLD.title
    OR NEW.instructions IS NOT OLD.instructions
    OR NEW.targetAsset IS NOT OLD.targetAsset
    OR NEW.location IS NOT OLD.location
    OR NEW.latitude IS NOT OLD.latitude
    OR NEW.longitude IS NOT OLD.longitude
    OR NEW.priority IS NOT OLD.priority
    OR NEW.status IS NOT OLD.status
    OR NEW.dueDate IS NOT OLD.dueDate
    OR NEW.templateVersionId IS NOT OLD.templateVersionId
    OR NEW.publishedAt IS NOT OLD.publishedAt
    OR NEW.firstPublishedAt IS NOT OLD.firstPublishedAt
    OR NEW.assignedToId IS NOT OLD.assignedToId
    OR NEW.claimedAt IS NOT OLD.claimedAt
    OR NEW.executionStatus IS NOT OLD.executionStatus
    OR NEW.enRouteAt IS NOT OLD.enRouteAt
    OR NEW.startedAt IS NOT OLD.startedAt
    OR NEW.draftSavedAt IS NOT OLD.draftSavedAt
    OR NEW.submittedAt IS NOT OLD.submittedAt
    OR NEW.responses IS NOT OLD.responses
    OR NEW.reviewerId IS NOT OLD.reviewerId
    OR NEW.reviewerClaimedAt IS NOT OLD.reviewerClaimedAt
    OR NEW.completedAt IS NOT OLD.completedAt
    OR NEW.submissionNumber IS NOT OLD.submissionNumber
    OR NEW.createdAt IS NOT OLD.createdAt
    OR NEW.createdBy IS NOT OLD.createdBy
    OR NEW.draftSavedById IS NOT OLD.draftSavedById))
BEGIN SELECT RAISE(ABORT,'Invalid cancellation or cancelled work'); END;

CREATE TRIGGER cancellation_periods AFTER UPDATE OF cancelledAt ON WorkOrder WHEN NEW.cancelledAt IS NOT NULL
BEGIN
    UPDATE WorkOrderAssignment SET endedAt=NEW.cancelledAt, endedById=NEW.updatedBy, endReason='CANCELLED'
    WHERE workOrderId=NEW.id AND endedAt IS NULL;
END;
CREATE TRIGGER cancelled_WorkOrderEvidence_INSERT BEFORE INSERT ON WorkOrderEvidence
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=NEW.workOrderId)
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderEvidence_UPDATE BEFORE UPDATE ON WorkOrderEvidence
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=OLD.workOrderId)
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderEvidence_DELETE BEFORE DELETE ON WorkOrderEvidence
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=OLD.workOrderId)
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderCurrentEvidence_INSERT BEFORE INSERT ON WorkOrderCurrentEvidence
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=NEW.workOrderId)
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderCurrentEvidence_UPDATE BEFORE UPDATE ON WorkOrderCurrentEvidence
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=OLD.workOrderId)
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderCurrentEvidence_DELETE BEFORE DELETE ON WorkOrderCurrentEvidence
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=OLD.workOrderId)
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderReview_INSERT BEFORE INSERT ON WorkOrderReview
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=(SELECT workOrderId FROM WorkOrderSubmission WHERE id=NEW.submissionId))
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderReview_UPDATE BEFORE UPDATE ON WorkOrderReview
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=(SELECT workOrderId FROM WorkOrderSubmission WHERE id=OLD.submissionId))
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderReview_DELETE BEFORE DELETE ON WorkOrderReview
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=(SELECT workOrderId FROM WorkOrderSubmission WHERE id=OLD.submissionId))
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderAssignment_INSERT BEFORE INSERT ON WorkOrderAssignment
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=NEW.workOrderId)
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
CREATE TRIGGER cancelled_WorkOrderSubmission_INSERT BEFORE INSERT ON WorkOrderSubmission
WHEN EXISTS(SELECT 1 FROM WorkOrder WHERE cancelledAt IS NOT NULL AND id=NEW.workOrderId)
BEGIN SELECT RAISE(ABORT,'Cancelled work is read-only'); END;
COMMIT;
