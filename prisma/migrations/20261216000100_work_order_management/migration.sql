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
    CHECK ("referenceNumber" GLOB 'WO-[0-9][0-9][0-9][0-9][0-1][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]'
        AND substr("referenceNumber", 8, 2) BETWEEN '01' AND '12'
        AND substr("referenceNumber", 11) <> '000000'),
    CHECK (("status" = 'PUBLISHED') = ("publishedAt" IS NOT NULL)),
    CHECK ("publishedAt" IS NULL OR "firstPublishedAt" IS NOT NULL),
    CONSTRAINT "WorkOrder_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrder_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- CreateTable
CREATE TABLE "WorkOrderSequence" (
    "monthKey" TEXT NOT NULL PRIMARY KEY CHECK (
        "monthKey" GLOB '[0-9][0-9][0-9][0-9][0-1][0-9]' AND substr("monthKey", 5) BETWEEN '01' AND '12'
    ),
    "lastNumber" INTEGER NOT NULL CHECK (typeof("lastNumber") = 'integer' AND "lastNumber" BETWEEN 1 AND 999999)
);

-- CreateTable
CREATE TABLE "WorkOrderHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workOrderId" TEXT,
    "referenceNumber" TEXT NOT NULL,
    "event" TEXT NOT NULL CHECK ("event" IN ('CREATED','UPDATED','TEMPLATE_CHANGED','PUBLISHED','UNPUBLISHED','DELETED')),
    "revision" INTEGER NOT NULL CHECK ("revision" >= 0),
    "templateVersionId" TEXT,
    "previousVersionId" TEXT,
    "actorId" TEXT NOT NULL,
    "creationRequestId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (("event" = 'CREATED') = ("creationRequestId" IS NOT NULL)),
    CONSTRAINT "WorkOrderHistory_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderHistory_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderHistory_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "WorkOrderTemplateVersion" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrder_referenceNumber_key" ON "WorkOrder"("referenceNumber");

-- CreateIndex
CREATE INDEX "WorkOrder_status_updatedAt_idx" ON "WorkOrder"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "WorkOrder_templateVersionId_idx" ON "WorkOrder"("templateVersionId");

-- CreateIndex
CREATE INDEX "WorkOrder_dueDate_idx" ON "WorkOrder"("dueDate");

-- CreateIndex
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

CREATE TRIGGER work_order_sequence_update
BEFORE UPDATE ON WorkOrderSequence
WHEN NEW.monthKey <> OLD.monthKey OR NEW.lastNumber <= OLD.lastNumber
BEGIN
    SELECT RAISE(ABORT, 'Monthly sequences can only advance');
END;

CREATE TRIGGER work_order_sequence_delete
BEFORE DELETE ON WorkOrderSequence
BEGIN
    SELECT RAISE(ABORT, 'Monthly sequences must be retained');
END;
