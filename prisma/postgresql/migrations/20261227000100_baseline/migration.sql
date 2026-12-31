-- The administrator provisions this schema before deployment.
-- Keep all unqualified objects in workforce and roll back partial DDL on failure.
BEGIN;
SET LOCAL search_path TO "workforce";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('WORKER', 'REVIEWER', 'ADMIN');

-- CreateEnum
CREATE TYPE "WorkOrderStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "WorkOrderPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "WorkOrderExecutionStatus" AS ENUM ('EN_ROUTE', 'IN_PROGRESS', 'AWAITING_REVIEW', 'UNDER_REVIEW', 'REVISION_REQUESTED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "WorkOrderEvent" AS ENUM ('AMENDED', 'CANCELLED', 'ASSIGNMENT_REQUESTED', 'ASSIGNMENT_REQUEST_WITHDRAWN', 'ASSIGNMENT_REQUEST_APPROVED', 'ASSIGNMENT_REQUEST_REJECTED', 'ASSIGNMENT_REQUEST_INVALIDATED', 'ASSIGNMENT_RELEASED', 'ASSIGNMENT_REASSIGNED', 'EN_ROUTE', 'WORK_STARTED', 'RESPONSES_SAVED', 'EVIDENCE_ADDED', 'EVIDENCE_REPLACED', 'EVIDENCE_REMOVED', 'SUBMITTED_FOR_REVIEW', 'REVIEW_CLAIMED', 'REVIEW_DRAFT_SAVED', 'REVISION_REQUESTED', 'RESUBMITTED_FOR_REVIEW', 'REVIEW_APPROVED', 'CREATED', 'UPDATED', 'TEMPLATE_CHANGED', 'PUBLISHED', 'UNPUBLISHED', 'CLAIMED', 'WORKLOAD_THRESHOLD_EXCEEDED', 'DELETED');

-- CreateEnum
CREATE TYPE "ReviewDecision" AS ENUM ('APPROVE', 'REQUEST_REVISION');

-- CreateEnum
CREATE TYPE "AssignmentRole" AS ENUM ('WORKER', 'REVIEWER');

-- CreateEnum
CREATE TYPE "AssignmentEnd" AS ENUM ('CANCELLED', 'RELEASED', 'REASSIGNED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "AssignmentRequestType" AS ENUM ('RELEASE', 'REASSIGNMENT');

-- CreateEnum
CREATE TYPE "AssignmentRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'INVALIDATED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'WORKER',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    "lastLoginAt" TIMESTAMP(3),
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "temporaryPasswordExpiresAt" TIMESTAMP(3),
    "activationTokenHash" TEXT,
    "activationExpiresAt" TIMESTAMP(3),
    "passwordChangedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderTemplate" (
    "id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "publishedNameKey" TEXT,
    "draftNameKey" TEXT,
    "draftName" TEXT,
    "draftDescription" TEXT,
    "draftDefinition" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "WorkOrderTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderTemplateVersion" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "definition" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedBy" TEXT NOT NULL,

    CONSTRAINT "WorkOrderTemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoginThrottle" (
    "key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "windowStartedAt" BIGINT NOT NULL,
    "blockedUntil" BIGINT,
    "updatedAt" BIGINT NOT NULL,

    CONSTRAINT "LoginThrottle_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "WorkOrder" (
    "cancelledAt" TIMESTAMP(3),
    "draftSavedById" TEXT,
    "id" TEXT NOT NULL,
    "referenceNumber" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "targetAsset" TEXT,
    "location" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "priority" "WorkOrderPriority" NOT NULL DEFAULT 'NORMAL',
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "dueDate" TEXT,
    "templateVersionId" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "firstPublishedAt" TIMESTAMP(3),
    "assignedToId" TEXT,
    "claimedAt" TIMESTAMP(3),
    "executionStatus" "WorkOrderExecutionStatus",
    "enRouteAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "draftSavedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "responses" JSONB,
    "reviewerId" TEXT,
    "reviewerClaimedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "submissionNumber" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderEvidence" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkOrderEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderSequence" (
    "monthKey" TEXT NOT NULL,
    "lastNumber" INTEGER NOT NULL,

    CONSTRAINT "WorkOrderSequence_pkey" PRIMARY KEY ("monthKey")
);

-- CreateTable
CREATE TABLE "WorkOrderHistory" (
    "administrativeReason" TEXT,
    "administrativeDetails" JSONB,
    "assignmentId" TEXT,
    "assignmentRequestId" TEXT,
    "assignmentReason" TEXT,
    "submissionId" TEXT,
    "id" TEXT NOT NULL,
    "workOrderId" TEXT,
    "referenceNumber" TEXT NOT NULL,
    "event" "WorkOrderEvent" NOT NULL,
    "revision" INTEGER NOT NULL,
    "templateVersionId" TEXT,
    "previousVersionId" TEXT,
    "actorId" TEXT NOT NULL,
    "creationRequestId" TEXT,
    "activeWorkload" INTEGER,
    "recommendedWorkload" INTEGER,
    "fieldId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkOrderHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderCurrentEvidence" (
    "workOrderId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,

    CONSTRAINT "WorkOrderCurrentEvidence_pkey" PRIMARY KEY ("workOrderId","fieldId")
);

-- CreateTable
CREATE TABLE "WorkOrderSubmission" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "templateVersionId" TEXT NOT NULL,
    "responses" JSONB NOT NULL,
    "submittedBy" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "revision" INTEGER NOT NULL,

    CONSTRAINT "WorkOrderSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderSubmissionEvidence" (
    "submissionId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,

    CONSTRAINT "WorkOrderSubmissionEvidence_pkey" PRIMARY KEY ("submissionId","fieldId")
);

-- CreateTable
CREATE TABLE "WorkOrderReview" (
    "finalizedById" TEXT,
    "draftSavedById" TEXT,
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "fieldComments" JSONB NOT NULL DEFAULT '{}',
    "remarks" TEXT,
    "decision" "ReviewDecision",
    "draftSavedAt" TIMESTAMP(3),
    "finalizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkOrderReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderAssignment" (
    "endedById" TEXT,
    "assignedById" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "role" "AssignmentRole" NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endReason" "AssignmentEnd",
    "enRouteAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),

    CONSTRAINT "WorkOrderAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderAssignmentRequest" (
    "replacementId" TEXT,
    "resolvedById" TEXT,
    "nominatedUserId" TEXT,
    "requestedById" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "role" "AssignmentRole" NOT NULL,
    "type" "AssignmentRequestType" NOT NULL,
    "status" "AssignmentRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolutionReason" TEXT,
    "creationRequestId" TEXT NOT NULL,

    CONSTRAINT "WorkOrderAssignmentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_activationTokenHash_key" ON "User"("activationTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderTemplate_publishedNameKey_key" ON "WorkOrderTemplate"("publishedNameKey");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderTemplate_draftNameKey_key" ON "WorkOrderTemplate"("draftNameKey");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderTemplateVersion_templateId_version_key" ON "WorkOrderTemplateVersion"("templateId", "version");

-- CreateIndex
CREATE INDEX "LoginThrottle_updatedAt_idx" ON "LoginThrottle"("updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrder_referenceNumber_key" ON "WorkOrder"("referenceNumber");

-- CreateIndex
CREATE INDEX "WorkOrder_reviewerId_executionStatus_idx" ON "WorkOrder"("reviewerId", "executionStatus");

-- CreateIndex
CREATE INDEX "WorkOrder_executionStatus_submittedAt_idx" ON "WorkOrder"("executionStatus", "submittedAt");

-- CreateIndex
CREATE INDEX "WorkOrder_status_updatedAt_idx" ON "WorkOrder"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "WorkOrder_assignedToId_status_idx" ON "WorkOrder"("assignedToId", "status");

-- CreateIndex
CREATE INDEX "WorkOrder_templateVersionId_idx" ON "WorkOrder"("templateVersionId");

-- CreateIndex
CREATE INDEX "WorkOrder_dueDate_idx" ON "WorkOrder"("dueDate");

-- CreateIndex
CREATE INDEX "WorkOrder_completedAt_id_idx" ON "WorkOrder"("completedAt", "id");

-- CreateIndex
CREATE INDEX "WorkOrder_firstPublishedAt_idx" ON "WorkOrder"("firstPublishedAt");

-- CreateIndex
CREATE INDEX "WorkOrder_cancelledAt_idx" ON "WorkOrder"("cancelledAt");

-- CreateIndex
CREATE INDEX "WorkOrderHistory_workOrderId_createdAt_idx" ON "WorkOrderHistory"("workOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkOrderHistory_referenceNumber_createdAt_idx" ON "WorkOrderHistory"("referenceNumber", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderHistory_actorId_creationRequestId_key" ON "WorkOrderHistory"("actorId", "creationRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderCurrentEvidence_evidenceId_key" ON "WorkOrderCurrentEvidence"("evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderSubmission_workOrderId_number_key" ON "WorkOrderSubmission"("workOrderId", "number");

-- CreateIndex
CREATE INDEX "WorkOrderSubmissionEvidence_evidenceId_idx" ON "WorkOrderSubmissionEvidence"("evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderReview_submissionId_key" ON "WorkOrderReview"("submissionId");

-- CreateIndex
CREATE INDEX "WorkOrderAssignment_userId_endedAt_idx" ON "WorkOrderAssignment"("userId", "endedAt");

-- CreateIndex
CREATE INDEX "WorkOrderAssignment_workOrderId_role_assignedAt_idx" ON "WorkOrderAssignment"("workOrderId", "role", "assignedAt");

-- CreateIndex
CREATE INDEX "WorkOrderAssignmentRequest_requestedById_requestedAt_idx" ON "WorkOrderAssignmentRequest"("requestedById", "requestedAt");

-- CreateIndex
CREATE INDEX "WorkOrderAssignmentRequest_status_requestedAt_idx" ON "WorkOrderAssignmentRequest"("status", "requestedAt");

-- CreateIndex
CREATE INDEX "WorkOrderAssignmentRequest_workOrderId_role_status_idx" ON "WorkOrderAssignmentRequest"("workOrderId", "role", "status");

-- CreateIndex
CREATE INDEX "WorkOrderAssignmentRequest_assignmentId_idx" ON "WorkOrderAssignmentRequest"("assignmentId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderAssignmentRequest_requestedById_creationRequestId_key" ON "WorkOrderAssignmentRequest"("requestedById", "creationRequestId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderTemplate" ADD CONSTRAINT "WorkOrderTemplate_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderTemplate" ADD CONSTRAINT "WorkOrderTemplate_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderTemplateVersion" ADD CONSTRAINT "WorkOrderTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "WorkOrderTemplate"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderTemplateVersion" ADD CONSTRAINT "WorkOrderTemplateVersion_publishedBy_fkey" FOREIGN KEY ("publishedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_draftSavedById_fkey" FOREIGN KEY ("draftSavedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderEvidence" ADD CONSTRAINT "WorkOrderEvidence_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderEvidence" ADD CONSTRAINT "WorkOrderEvidence_uploadedBy_fkey" FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderHistory" ADD CONSTRAINT "WorkOrderHistory_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "WorkOrderAssignment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderHistory" ADD CONSTRAINT "WorkOrderHistory_assignmentRequestId_fkey" FOREIGN KEY ("assignmentRequestId") REFERENCES "WorkOrderAssignmentRequest"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderHistory" ADD CONSTRAINT "WorkOrderHistory_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "WorkOrderSubmission"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderHistory" ADD CONSTRAINT "WorkOrderHistory_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderHistory" ADD CONSTRAINT "WorkOrderHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderHistory" ADD CONSTRAINT "WorkOrderHistory_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderHistory" ADD CONSTRAINT "WorkOrderHistory_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "WorkOrderTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderCurrentEvidence" ADD CONSTRAINT "WorkOrderCurrentEvidence_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderCurrentEvidence" ADD CONSTRAINT "WorkOrderCurrentEvidence_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "WorkOrderEvidence"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderSubmission" ADD CONSTRAINT "WorkOrderSubmission_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderSubmission" ADD CONSTRAINT "WorkOrderSubmission_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "WorkOrderTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderSubmission" ADD CONSTRAINT "WorkOrderSubmission_submittedBy_fkey" FOREIGN KEY ("submittedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderSubmissionEvidence" ADD CONSTRAINT "WorkOrderSubmissionEvidence_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "WorkOrderSubmission"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderSubmissionEvidence" ADD CONSTRAINT "WorkOrderSubmissionEvidence_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "WorkOrderEvidence"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderReview" ADD CONSTRAINT "WorkOrderReview_finalizedById_fkey" FOREIGN KEY ("finalizedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderReview" ADD CONSTRAINT "WorkOrderReview_draftSavedById_fkey" FOREIGN KEY ("draftSavedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderReview" ADD CONSTRAINT "WorkOrderReview_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "WorkOrderSubmission"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderReview" ADD CONSTRAINT "WorkOrderReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignment" ADD CONSTRAINT "WorkOrderAssignment_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignment" ADD CONSTRAINT "WorkOrderAssignment_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignment" ADD CONSTRAINT "WorkOrderAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignment" ADD CONSTRAINT "WorkOrderAssignment_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignmentRequest" ADD CONSTRAINT "WorkOrderAssignmentRequest_replacementId_fkey" FOREIGN KEY ("replacementId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignmentRequest" ADD CONSTRAINT "WorkOrderAssignmentRequest_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignmentRequest" ADD CONSTRAINT "WorkOrderAssignmentRequest_nominatedUserId_fkey" FOREIGN KEY ("nominatedUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignmentRequest" ADD CONSTRAINT "WorkOrderAssignmentRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignmentRequest" ADD CONSTRAINT "WorkOrderAssignmentRequest_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkOrderAssignmentRequest" ADD CONSTRAINT "WorkOrderAssignmentRequest_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "WorkOrderAssignment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

COMMIT;
