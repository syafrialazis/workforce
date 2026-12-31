BEGIN IMMEDIATE;

ALTER TABLE "WorkOrder" ADD COLUMN "assignedToId" TEXT
    REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkOrder" ADD COLUMN "claimedAt" DATETIME
    CONSTRAINT "WorkOrder_assignment" CHECK (
        ("assignedToId" IS NULL AND "claimedAt" IS NULL) OR
        ("assignedToId" IS NOT NULL AND "claimedAt" IS NOT NULL AND "status" = 'PUBLISHED')
    );
CREATE INDEX "WorkOrder_assignedToId_status_idx" ON "WorkOrder"("assignedToId", "status");

-- SQLite requires rebuilding the history table to extend its event constraint.
CREATE TABLE "new_WorkOrderHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workOrderId" TEXT,
    "referenceNumber" TEXT NOT NULL,
    "event" TEXT NOT NULL CHECK ("event" IN ('CREATED','UPDATED','TEMPLATE_CHANGED','PUBLISHED','UNPUBLISHED','DELETED','CLAIMED','WORKLOAD_THRESHOLD_EXCEEDED')),
    "revision" INTEGER NOT NULL CHECK ("revision" >= 0),
    "templateVersionId" TEXT,
    "previousVersionId" TEXT,
    "actorId" TEXT NOT NULL,
    "creationRequestId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeWorkload" INTEGER,
    "recommendedWorkload" INTEGER,
    CHECK (
        ("event" <> 'WORKLOAD_THRESHOLD_EXCEEDED' AND "activeWorkload" IS NULL AND "recommendedWorkload" IS NULL)
        OR ("event" = 'WORKLOAD_THRESHOLD_EXCEEDED' AND typeof("activeWorkload") = 'integer'
            AND typeof("recommendedWorkload") = 'integer' AND "recommendedWorkload" > 0
            AND "activeWorkload" = "recommendedWorkload" + 1)
    ),
    CHECK (("event" = 'CREATED') = ("creationRequestId" IS NOT NULL)),
    CONSTRAINT "WorkOrderHistory_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderHistory_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderHistory_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
INSERT INTO "new_WorkOrderHistory" (
    id, workOrderId, referenceNumber, event, revision, templateVersionId,
    previousVersionId, actorId, creationRequestId, createdAt
)
SELECT id, workOrderId, referenceNumber, event, revision, templateVersionId,
       previousVersionId, actorId, creationRequestId, createdAt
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
