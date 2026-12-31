-- Extend the event constraint without rebuilding operational tables.
BEGIN IMMEDIATE;
CREATE TEMP TABLE saved_history AS SELECT * FROM WorkOrderHistory;
DROP TABLE WorkOrderHistory;
CREATE TABLE "WorkOrderHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workOrderId" TEXT,
    "referenceNumber" TEXT NOT NULL,
    "event" TEXT NOT NULL CHECK ("event" IN ('AMENDED','CANCELLED','CREATED','UPDATED','TEMPLATE_CHANGED','PUBLISHED','UNPUBLISHED','DELETED','CLAIMED','WORKLOAD_THRESHOLD_EXCEEDED',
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
    CHECK (event NOT IN ('CANCELLED','AMENDED') OR (length(trim(coalesce(administrativeReason,''))) BETWEEN 1 AND 2000 AND administrativeDetails IS NOT NULL AND json_valid(administrativeDetails))),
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
INSERT INTO WorkOrderHistory SELECT * FROM saved_history;
DROP TABLE saved_history;
CREATE INDEX "WorkOrderHistory_workOrderId_createdAt_idx" ON "WorkOrderHistory"("workOrderId", "createdAt");
CREATE INDEX "WorkOrderHistory_referenceNumber_createdAt_idx" ON "WorkOrderHistory"("referenceNumber", "createdAt");
CREATE UNIQUE INDEX "WorkOrderHistory_actorId_creationRequestId_key" ON "WorkOrderHistory"("actorId", "creationRequestId");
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
CREATE TRIGGER history_assignment_scope BEFORE INSERT ON WorkOrderHistory
WHEN (NEW.assignmentId IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM WorkOrderAssignment WHERE id=NEW.assignmentId AND workOrderId=NEW.workOrderId))
  OR (NEW.assignmentRequestId IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM WorkOrderAssignmentRequest WHERE id=NEW.assignmentRequestId AND assignmentId=NEW.assignmentId))
BEGIN SELECT RAISE(ABORT,'Invalid assignment history link'); END;

-- A published amendment must be a separate administrator operation.
CREATE TRIGGER published_amendment BEFORE UPDATE ON WorkOrder
WHEN OLD.status='PUBLISHED' AND (
    NEW.title IS NOT OLD.title OR
    NEW.instructions IS NOT OLD.instructions OR
    NEW.targetAsset IS NOT OLD.targetAsset OR
    NEW.location IS NOT OLD.location OR
    NEW.latitude IS NOT OLD.latitude OR
    NEW.longitude IS NOT OLD.longitude OR
    NEW.priority IS NOT OLD.priority OR
    NEW.dueDate IS NOT OLD.dueDate)
BEGIN
    SELECT RAISE(ABORT,'Invalid published amendment') WHERE
        NEW.revision<>OLD.revision+1 OR OLD.completedAt IS NOT NULL OR OLD.cancelledAt IS NOT NULL
        OR NOT EXISTS (SELECT 1 FROM User WHERE id=NEW.updatedBy AND isActive=1 AND role='ADMIN')
        OR NEW.status IS NOT OLD.status
        OR NEW.templateVersionId IS NOT OLD.templateVersionId
        OR NEW.publishedAt IS NOT OLD.publishedAt
        OR NEW.createdAt IS NOT OLD.createdAt
        OR NEW.createdBy IS NOT OLD.createdBy
        OR NEW.assignedToId IS NOT OLD.assignedToId
        OR NEW.claimedAt IS NOT OLD.claimedAt
        OR NEW.enRouteAt IS NOT OLD.enRouteAt
        OR NEW.startedAt IS NOT OLD.startedAt
        OR NEW.executionStatus IS NOT OLD.executionStatus
        OR NEW.responses IS NOT OLD.responses
        OR NEW.draftSavedAt IS NOT OLD.draftSavedAt
        OR NEW.draftSavedById IS NOT OLD.draftSavedById
        OR NEW.submittedAt IS NOT OLD.submittedAt
        OR NEW.reviewerId IS NOT OLD.reviewerId
        OR NEW.reviewerClaimedAt IS NOT OLD.reviewerClaimedAt
        OR NEW.submissionNumber IS NOT OLD.submissionNumber
        OR NEW.completedAt IS NOT OLD.completedAt
        OR NEW.cancelledAt IS NOT OLD.cancelledAt;
END;

-- Only a guarded metadata edit can leave a waiting order unchanged.
DROP TRIGGER work_order_execution_update;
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
  OR (NEW.priority IS OLD.priority AND NEW.dueDate IS OLD.dueDate
      AND NEW.executionStatus IS 'AWAITING_REVIEW' AND OLD.executionStatus IS NOT 'IN_PROGRESS'
      AND OLD.executionStatus IS NOT 'REVISION_REQUESTED' AND OLD.reviewerId IS NEW.reviewerId
      AND OLD.assignedToId IS NEW.assignedToId)
  OR (NEW.priority IS OLD.priority AND NEW.dueDate IS OLD.dueDate
      AND OLD.executionStatus IS 'AWAITING_REVIEW' AND NEW.executionStatus IS NOT 'UNDER_REVIEW'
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
COMMIT;
