-- Use psql as the migration owner on an isolated, empty PostgreSQL test database.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO "workforce";

DO $$
DECLARE
    admin_id text := gen_random_uuid()::text;
    worker_id text := gen_random_uuid()::text;
    reviewer_id text := gen_random_uuid()::text;
    other_id text := gen_random_uuid()::text;
    template_id text := gen_random_uuid()::text;
    version_id text := gen_random_uuid()::text;
    field_id text := gen_random_uuid()::text;
    order_id text := gen_random_uuid()::text;
    original_file text := gen_random_uuid()::text;
    new_file text := gen_random_uuid()::text;
    first_attempt text;
    second_attempt text;
    stamp timestamp := timestamp '2026-01-01 10:00:00';
BEGIN
    INSERT INTO "User" (id, email, name, "passwordHash", role, "updatedAt") VALUES
        (admin_id, 'admin@example.invalid', 'Admin', 'unused', 'ADMIN', stamp),
        (worker_id, 'worker@example.invalid', 'Worker', 'unused', 'WORKER', stamp),
        (reviewer_id, 'reviewer@example.invalid', 'Reviewer', 'unused', 'REVIEWER', stamp),
        (other_id, 'another@example.invalid', 'Another', 'unused', 'REVIEWER', stamp);
    INSERT INTO "WorkOrderTemplate" (id, "publishedNameKey", "updatedAt", "createdBy", "updatedBy")
    VALUES (template_id, 'inspection', stamp, admin_id, admin_id);
    INSERT INTO "WorkOrderTemplateVersion" (id, "templateId", version, name, definition, "publishedBy")
    VALUES (version_id, template_id, 1, 'Inspection',
        jsonb_build_object('fields', jsonb_build_array(jsonb_build_object('id',field_id))), admin_id);
    INSERT INTO "WorkOrder" (id, "referenceNumber", title, "templateVersionId", "createdBy", "updatedBy",
        "updatedAt", status, "firstPublishedAt", "publishedAt")
    VALUES (order_id, 'WO-202601-000001', 'Inspection', version_id, admin_id, admin_id,
        stamp, 'PUBLISHED', stamp, stamp);

    BEGIN
        UPDATE "WorkOrder" SET title = 'Unauthorized', "updatedBy" = worker_id, revision = 1 WHERE id = order_id;
        RAISE EXCEPTION 'Worker amendment accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrder" SET title = 'New title', revision = 1 WHERE id = order_id;
    UPDATE "WorkOrder" SET "assignedToId" = worker_id, "claimedAt" = stamp, revision = 2 WHERE id = order_id;
    BEGIN
        UPDATE "WorkOrder" SET title = 'Too late', revision = 3 WHERE id = order_id;
        RAISE EXCEPTION 'Description changed after assignment';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrder" SET "dueDate" = '2026-01-02', priority = 'HIGH', revision = 3 WHERE id = order_id;
    UPDATE "WorkOrder" SET "executionStatus" = 'IN_PROGRESS', "startedAt" = stamp, revision = 4 WHERE id = order_id;

    BEGIN
        INSERT INTO "WorkOrderEvidence" (id, "workOrderId", "fieldId", "originalName", "mediaType", "sizeBytes", sha256, "uploadedBy")
        VALUES (original_file, order_id, field_id, 'sample.png', 'image/png', 10, repeat('a',64), other_id);
        RAISE EXCEPTION 'Foreign upload accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    INSERT INTO "WorkOrderEvidence" (id, "workOrderId", "fieldId", "originalName", "mediaType", "sizeBytes", sha256, "uploadedBy")
    VALUES (original_file, order_id, field_id, 'sample.png', 'image/png', 10485760, repeat('a',64), worker_id);
    BEGIN
        UPDATE "WorkOrder" SET "submissionNumber" = 1 WHERE id = order_id;
        RAISE EXCEPTION 'Unbacked counter accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrder" SET "executionStatus" = 'AWAITING_REVIEW', responses = '{}',
        "submittedAt" = stamp, revision = 5 WHERE id = order_id;
    SELECT id INTO STRICT first_attempt FROM "WorkOrderSubmission" WHERE "workOrderId" = order_id
        AND number = 1 AND revision = 5 AND "submittedBy" = worker_id;
    INSERT INTO "WorkOrderHistory" (id, "workOrderId", "referenceNumber", event, revision, "actorId")
    VALUES (gen_random_uuid()::text, order_id, 'WO-202601-000001', 'SUBMITTED_FOR_REVIEW', 5, worker_id);
    IF NOT EXISTS (SELECT FROM "WorkOrderHistory" WHERE "submissionId" = first_attempt)
    THEN RAISE EXCEPTION 'Missing submission history link'; END IF;
    BEGIN
        UPDATE "WorkOrderSubmission" SET responses = '{}' WHERE id = first_attempt;
        RAISE EXCEPTION 'Snapshot edit accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        DELETE FROM "WorkOrderCurrentEvidence" WHERE "evidenceId" = original_file;
        RAISE EXCEPTION 'Evidence detached during review';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrder" SET "executionStatus" = 'UNDER_REVIEW', "reviewerId" = reviewer_id,
        "reviewerClaimedAt" = stamp, revision = 6 WHERE id = order_id;
    BEGIN
        INSERT INTO "WorkOrderReview" (id, "submissionId", "reviewerId", "draftSavedById", "draftSavedAt", "updatedAt")
        VALUES (gen_random_uuid()::text, first_attempt, other_id, other_id, stamp, stamp);
        RAISE EXCEPTION 'Foreign review accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    INSERT INTO "WorkOrderReview" (id, "submissionId", "reviewerId", "draftSavedById", "draftSavedAt", "updatedAt", "fieldComments")
    VALUES (gen_random_uuid()::text, first_attempt, reviewer_id, reviewer_id, stamp, stamp,
        jsonb_build_object(field_id, repeat('a',2000)));
    BEGIN
        UPDATE "WorkOrderReview" SET "fieldComments" = '{"unknown":"note"}' WHERE "submissionId" = first_attempt;
        RAISE EXCEPTION 'Unknown feedback field accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrder" SET "reviewerId" = other_id, "updatedBy" = admin_id, revision = 7 WHERE id = order_id;
    BEGIN
        UPDATE "WorkOrderReview" SET decision = 'REQUEST_REVISION', "finalizedById" = other_id,
            "finalizedAt" = stamp, remarks = '  ' WHERE "submissionId" = first_attempt;
        RAISE EXCEPTION 'Empty revision reason accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrderReview" SET decision = 'REQUEST_REVISION', "finalizedById" = other_id,
        "finalizedAt" = stamp + interval '30 seconds', remarks = 'Replace file' WHERE "submissionId" = first_attempt;
    IF NOT EXISTS (SELECT FROM "WorkOrderReview" WHERE "submissionId" = first_attempt
        AND "reviewerId" = reviewer_id AND "draftSavedById" = reviewer_id AND "finalizedById" = other_id)
    THEN RAISE EXCEPTION 'Handover lost review attribution'; END IF;
    UPDATE "WorkOrder" SET "executionStatus" = 'REVISION_REQUESTED', revision = 8 WHERE id = order_id;
    BEGIN
        UPDATE "WorkOrderReview" SET remarks = 'Edited' WHERE "submissionId" = first_attempt;
        RAISE EXCEPTION 'Final decision edited';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    DELETE FROM "WorkOrderCurrentEvidence" WHERE "evidenceId" = original_file;
    BEGIN
        DELETE FROM "WorkOrderEvidence" WHERE id = original_file;
        RAISE EXCEPTION 'Historical evidence removed';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    INSERT INTO "WorkOrderEvidence" (id, "workOrderId", "fieldId", "originalName", "mediaType", "sizeBytes", sha256, "uploadedBy")
    VALUES (new_file, order_id, field_id, 'replacement.png', 'image/png', 1, repeat('b',64), worker_id);
    BEGIN
        UPDATE "WorkOrder" SET "executionStatus" = 'UNDER_REVIEW', "submittedAt" = stamp + interval '1 second',
            revision = 9 WHERE id = order_id;
        RAISE EXCEPTION 'Resubmission before revision decision accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF NOT EXISTS (SELECT FROM "WorkOrder" WHERE id = order_id AND "submissionNumber" = 1
        AND revision = 8 AND "executionStatus" = 'REVISION_REQUESTED')
       OR EXISTS (SELECT FROM "WorkOrderSubmission" WHERE "workOrderId" = order_id AND number = 2)
    THEN RAISE EXCEPTION 'Failed submission left partial changes'; END IF;
    stamp := stamp + interval '1 minute';
    UPDATE "WorkOrder" SET "executionStatus" = 'UNDER_REVIEW', "submittedAt" = stamp, revision = 9 WHERE id = order_id;
    SELECT id INTO STRICT second_attempt FROM "WorkOrderSubmission" WHERE "workOrderId" = order_id AND number = 2;
    IF NOT EXISTS (SELECT FROM "WorkOrderSubmissionEvidence" WHERE "submissionId" = first_attempt AND "evidenceId" = original_file)
       OR NOT EXISTS (SELECT FROM "WorkOrderSubmissionEvidence" WHERE "submissionId" = second_attempt AND "evidenceId" = new_file)
       OR NOT EXISTS (SELECT FROM "WorkOrder" WHERE id = order_id AND "submissionNumber" = 2)
    THEN RAISE EXCEPTION 'Incorrect snapshot or counter'; END IF;

    BEGIN
        UPDATE "WorkOrder" SET "cancelledAt" = stamp, priority = 'LOW', revision = 10 WHERE id = order_id;
        RAISE EXCEPTION 'Cancellation also amended priority';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO "WorkOrderHistory" (id, "workOrderId", "referenceNumber", event, revision, "actorId")
        VALUES (gen_random_uuid()::text, order_id, 'WO-202601-000001', 'AMENDED', 3, admin_id);
        RAISE EXCEPTION 'Amendment without reason and details accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- Exercise cancellation, then roll back this branch and complete the same order.
    BEGIN
        UPDATE "WorkOrder" SET "cancelledAt" = stamp, "updatedBy" = admin_id, revision = 10 WHERE id = order_id;
        IF (SELECT count(*) FROM "WorkOrderAssignment" WHERE "workOrderId" = order_id
            AND "endReason" = 'CANCELLED' AND "endedAt" = stamp AND "endedById" = admin_id) <> 2
        THEN RAISE EXCEPTION 'Cancellation did not close both periods'; END IF;
        BEGIN
            UPDATE "WorkOrder" SET "cancelledAt" = NULL WHERE id = order_id;
            RAISE EXCEPTION 'Cancellation reversed';
        EXCEPTION WHEN check_violation THEN NULL;
        END;
        BEGIN
            INSERT INTO "WorkOrderReview" (id, "submissionId", "reviewerId", "draftSavedById", "draftSavedAt", "updatedAt")
            VALUES (gen_random_uuid()::text, second_attempt, other_id, other_id, stamp, stamp);
            RAISE EXCEPTION 'Review on cancelled work accepted';
        EXCEPTION WHEN check_violation THEN NULL;
        END;
        RAISE EXCEPTION 'Roll back cancellation fixture' USING ERRCODE = 'Z4001';
    EXCEPTION WHEN SQLSTATE 'Z4001' THEN NULL;
    END;

    INSERT INTO "WorkOrderReview" (id, "submissionId", "reviewerId", "finalizedById", "finalizedAt", "updatedAt", decision)
    VALUES (gen_random_uuid()::text, second_attempt, other_id, other_id, stamp, stamp, 'APPROVE');
    UPDATE "WorkOrder" SET "executionStatus" = 'COMPLETED', "completedAt" = stamp, revision = 10 WHERE id = order_id;
    IF (SELECT count(*) FROM "WorkOrderAssignment" WHERE "workOrderId" = order_id AND "endReason" = 'COMPLETED') <> 2
    THEN RAISE EXCEPTION 'Completion did not close both periods'; END IF;
    BEGIN
        UPDATE "WorkOrder" SET "cancelledAt" = stamp, revision = 11 WHERE id = order_id;
        RAISE EXCEPTION 'Completed order cancelled';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$$;

ROLLBACK;
