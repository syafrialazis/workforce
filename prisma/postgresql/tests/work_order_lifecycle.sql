-- Run as the migration owner only on an isolated, empty PostgreSQL test database.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO "workforce";

DO $$
DECLARE
    admin_id text := gen_random_uuid()::text;
    worker_id text := gen_random_uuid()::text;
    next_worker text := gen_random_uuid()::text;
    template_id text := gen_random_uuid()::text;
    version_id text := gen_random_uuid()::text;
    order_id text := gen_random_uuid()::text;
    period_id text;
    request_id text := gen_random_uuid()::text;
    at_time timestamp := timestamp '2024-02-29 10:00:00';
BEGIN
    INSERT INTO "WorkOrderSequence" VALUES ('202402', 999998);
    UPDATE "WorkOrderSequence" SET "lastNumber" = 999999 WHERE "monthKey" = '202402';
    BEGIN
        INSERT INTO "WorkOrderSequence" VALUES ('202413', 1);
        RAISE EXCEPTION 'Invalid sequence month accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrderSequence" SET "lastNumber" = 1000000 WHERE "monthKey" = '202402';
        RAISE EXCEPTION 'Sequence overflow accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrderSequence" SET "lastNumber" = 1 WHERE "monthKey" = '202402';
        RAISE EXCEPTION 'Counter rollback accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        DELETE FROM "WorkOrderSequence" WHERE "monthKey" = '202402';
        RAISE EXCEPTION 'Sequence deletion accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF (SELECT "lastNumber" FROM "WorkOrderSequence" WHERE "monthKey" = '202402') IS DISTINCT FROM 999999
    THEN RAISE EXCEPTION 'Failed writes changed the sequence'; END IF;

    INSERT INTO "User" (id, email, name, "passwordHash", role, "updatedAt") VALUES
        (admin_id, 'admin@example.invalid', 'Admin', 'unused', 'ADMIN', at_time),
        (worker_id, 'worker@example.invalid', 'Worker', 'unused', 'WORKER', at_time),
        (next_worker, 'other@example.invalid', 'Other', 'unused', 'WORKER', at_time);
    INSERT INTO "WorkOrderTemplate" (id, "publishedNameKey", "updatedAt", "createdBy", "updatedBy")
    VALUES (template_id, 'inspection', at_time, admin_id, admin_id);
    INSERT INTO "WorkOrderTemplateVersion" (id, "templateId", version, name, definition, "publishedBy")
    VALUES (version_id, template_id, 1, 'Inspection', '{}', admin_id);
    INSERT INTO "WorkOrder" (id, "referenceNumber", title, "dueDate", "templateVersionId", "createdBy", "updatedBy", "updatedAt")
    VALUES (order_id, 'WO-202402-999999', 'Inspection', '2024-02-29', version_id, admin_id, admin_id, at_time);
    BEGIN
        UPDATE "WorkOrder" SET "dueDate" = '2023-02-29' WHERE id = order_id;
        RAISE EXCEPTION 'Impossible date accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrder" SET latitude = 0 WHERE id = order_id;
        RAISE EXCEPTION 'Unpaired coordinate accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrder" SET latitude = 0, longitude = 181 WHERE id = order_id;
        RAISE EXCEPTION 'Out-of-range longitude accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrder" SET "referenceNumber" = 'WO-202402-000001' WHERE id = order_id;
        RAISE EXCEPTION 'Reference change accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF NOT workforce.responses_fit(jsonb_build_object('a', repeat('x', 524280)))
        OR workforce.responses_fit(jsonb_build_object('a', repeat('x', 524281)))
        OR workforce.responses_fit('[]'::jsonb)
    THEN RAISE EXCEPTION 'Incorrect response format or byte limit'; END IF;

    UPDATE "WorkOrder" SET status = 'PUBLISHED', "publishedAt" = at_time, "firstPublishedAt" = at_time,
        latitude = -90, longitude = 180, revision = 1 WHERE id = order_id;
    BEGIN
        DELETE FROM "WorkOrder" WHERE id = order_id;
        RAISE EXCEPTION 'Published order deleted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrder" SET "assignedToId" = worker_id, "claimedAt" = at_time, revision = 2 WHERE id = order_id;
    SELECT id INTO STRICT period_id FROM "WorkOrderAssignment"
        WHERE "workOrderId" = order_id AND "userId" = worker_id AND "endedAt" IS NULL;
    BEGIN
        INSERT INTO "WorkOrderAssignment" (id, "workOrderId", role, "userId", "assignedAt", "assignedById")
        VALUES (gen_random_uuid()::text, order_id, 'WORKER', worker_id, at_time, worker_id);
        RAISE EXCEPTION 'Duplicate open assignment accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrder" SET "executionStatus" = 'AWAITING_REVIEW', "submittedAt" = at_time,
            responses = '{}', revision = 3 WHERE id = order_id;
        RAISE EXCEPTION 'Submission without starting accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrder" SET "executionStatus" = 'IN_PROGRESS', "startedAt" = at_time, revision = 3 WHERE id = order_id;
    BEGIN
        UPDATE "WorkOrder" SET "assignedToId" = next_worker, "startedAt" = NULL,
            "executionStatus" = NULL, "updatedBy" = worker_id, revision = 4 WHERE id = order_id;
        RAISE EXCEPTION 'Non-admin handover accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    INSERT INTO "WorkOrderAssignmentRequest" (id, "workOrderId", "assignmentId", role, type,
        "requestedById", reason, "requestedAt", "creationRequestId")
    VALUES (request_id, order_id, period_id, 'WORKER', 'REASSIGNMENT', worker_id, 'Shift change', at_time, gen_random_uuid()::text);
    BEGIN
        INSERT INTO "WorkOrderAssignmentRequest" (id, "workOrderId", "assignmentId", role, type,
            "requestedById", reason, "requestedAt", "creationRequestId")
        VALUES (gen_random_uuid()::text, order_id, period_id, 'WORKER', 'RELEASE', worker_id, 'Duplicate', at_time, gen_random_uuid()::text);
        RAISE EXCEPTION 'Duplicate pending request accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrderAssignmentRequest" SET status = 'WITHDRAWN', "resolvedAt" = at_time,
            "resolvedById" = next_worker, "resolutionReason" = 'Withdrawn' WHERE id = request_id;
        RAISE EXCEPTION 'Another worker withdrew the request';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrderAssignmentRequest" SET status = 'APPROVED', "resolvedAt" = at_time,
        "resolvedById" = admin_id, "replacementId" = next_worker, "resolutionReason" = 'Approved' WHERE id = request_id;
    UPDATE "WorkOrder" SET "assignedToId" = next_worker, "startedAt" = NULL,
        "executionStatus" = NULL, "updatedBy" = admin_id, revision = 4 WHERE id = order_id;
    IF NOT EXISTS (SELECT FROM "WorkOrderAssignment" WHERE id = period_id AND "endReason" = 'REASSIGNED'
                   AND "endedAt" = at_time AND "startedAt" = at_time AND "endedById" = admin_id)
       OR NOT EXISTS (SELECT FROM "WorkOrderAssignment" WHERE "workOrderId" = order_id
                   AND "userId" = next_worker AND "endedAt" IS NULL AND "startedAt" IS NULL)
    THEN RAISE EXCEPTION 'Incorrect handover history'; END IF;
    INSERT INTO "WorkOrderHistory" (id, "workOrderId", "referenceNumber", event, revision,
        "actorId", "assignmentId", "assignmentRequestId", "assignmentReason")
    VALUES (gen_random_uuid()::text, order_id, 'WO-202402-999999', 'ASSIGNMENT_REASSIGNED',
        4, admin_id, period_id, request_id, 'Shift change');
    BEGIN
        INSERT INTO "WorkOrderHistory" (id, "workOrderId", "referenceNumber", event, revision,
            "actorId", "assignmentId", "assignmentRequestId")
        SELECT gen_random_uuid()::text, order_id, 'WO-202402-999999', 'ASSIGNMENT_REQUEST_APPROVED',
            4, admin_id, id, request_id FROM "WorkOrderAssignment"
            WHERE "workOrderId" = order_id AND "userId" = next_worker;
        RAISE EXCEPTION 'History linked to the wrong assignment';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrderAssignment" SET "endedAt" = at_time + interval '1 hour' WHERE id = period_id;
        RAISE EXCEPTION 'Closed assignment changed';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrderAssignmentRequest" SET reason = 'Changed' WHERE id = request_id;
        RAISE EXCEPTION 'Resolved request changed';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE "WorkOrder" SET "assignedToId" = NULL, "claimedAt" = NULL, revision = 5 WHERE id = order_id;
    IF NOT EXISTS (SELECT FROM "WorkOrderAssignment" WHERE "workOrderId" = order_id
        AND "userId" = next_worker AND "endReason" = 'RELEASED')
    THEN RAISE EXCEPTION 'Missing release history'; END IF;
END;
$$;

ROLLBACK;
