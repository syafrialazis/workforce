BEGIN;
SET LOCAL search_path TO "workforce";

-- Monthly reference high-water marks survive draft deletion.
ALTER TABLE "WorkOrderSequence"
    ADD CONSTRAINT sequence_month CHECK ("monthKey" ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
    ADD CONSTRAINT sequence_range CHECK ("lastNumber" BETWEEN 1 AND 999999);

CREATE FUNCTION workforce.guard_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR NEW."monthKey" <> OLD."monthKey" OR NEW."lastNumber" <= OLD."lastNumber" THEN
        RAISE EXCEPTION 'Monthly sequences may only advance' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER sequence_guard BEFORE UPDATE OR DELETE ON "WorkOrderSequence"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_sequence();

-- JSONB renders extra spaces between members. Count compact key/value bytes for
-- the application's flat answer objects without stripping spaces from strings.
CREATE FUNCTION workforce.responses_fit(answers jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT CASE
        WHEN jsonb_typeof(answers) <> 'object' THEN false
        WHEN octet_length(answers::text) <= 524288 THEN true
        ELSE (SELECT 1 + sum(octet_length(to_json(key)::text) + octet_length(value::text) + 2)
              FROM jsonb_each(answers)) <= 524288
    END
$$;

ALTER TABLE "WorkOrder"
    ADD CONSTRAINT order_reference CHECK (
        "referenceNumber" ~ '^WO-[0-9]{4}(0[1-9]|1[0-2])-[0-9]{6}$'
        AND right("referenceNumber", 6) <> '000000'),
    ADD CONSTRAINT order_revision CHECK ("revision" >= 0 AND "submissionNumber" >= 0),
    ADD CONSTRAINT order_due_date CHECK (
        "dueDate" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        -- ISO year 0000 is a leap year. PostgreSQL dates have no year zero.
        AND pg_input_is_valid(regexp_replace("dueDate", '^0000-', '2000-'), 'date')),
    ADD CONSTRAINT order_coordinates CHECK (
        ("latitude" IS NULL) = ("longitude" IS NULL)
        AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180),
    ADD CONSTRAINT order_publication CHECK (
        ("status" = 'PUBLISHED') = ("publishedAt" IS NOT NULL)
        AND ("publishedAt" IS NULL OR "firstPublishedAt" IS NOT NULL)),
    ADD CONSTRAINT order_ownership CHECK (
        ("assignedToId" IS NULL) = ("claimedAt" IS NULL)
        AND ("assignedToId" IS NULL OR "status" = 'PUBLISHED')
        AND ("reviewerId" IS NULL) = ("reviewerClaimedAt" IS NULL)
        AND ("reviewerId" IS NULL OR "reviewerId" IS DISTINCT FROM "assignedToId")
        AND CASE WHEN "executionStatus" = 'REVISION_REQUESTED' THEN true
                 WHEN "executionStatus" IN ('UNDER_REVIEW','COMPLETED') THEN "reviewerId" IS NOT NULL
                 ELSE "reviewerId" IS NULL END
        AND ("completedAt" IS NOT NULL) = ("executionStatus" IS NOT DISTINCT FROM 'COMPLETED')),
    ADD CONSTRAINT order_execution CHECK (
        ("assignedToId" IS NOT NULL OR ("startedAt" IS NULL AND "enRouteAt" IS NULL))
        AND ("enRouteAt" IS NULL OR "enRouteAt" >= "claimedAt")
        AND ("startedAt" IS NULL OR "startedAt" >= coalesce("enRouteAt", "claimedAt"))
        AND CASE WHEN "executionStatus" IS NULL THEN "startedAt" IS NULL AND "enRouteAt" IS NULL
                 WHEN "executionStatus" = 'EN_ROUTE' THEN "startedAt" IS NULL AND "enRouteAt" IS NOT NULL
                 WHEN "executionStatus" = 'IN_PROGRESS' THEN "startedAt" IS NOT NULL
                 ELSE true END),
    ADD CONSTRAINT order_answers CHECK (
        ("responses" IS NULL OR workforce.responses_fit("responses"))
        AND ("draftSavedById" IS NULL OR "draftSavedAt" IS NOT NULL)
        AND ("draftSavedAt" IS NULL OR ("responses" IS NOT NULL AND "status" = 'PUBLISHED'))
        AND CASE WHEN "executionStatus" IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED','COMPLETED')
                 THEN "status" = 'PUBLISHED' AND "submittedAt" IS NOT NULL AND "responses" IS NOT NULL
                 ELSE "submittedAt" IS NULL AND ("responses" IS NULL) = ("draftSavedAt" IS NULL) END);

CREATE FUNCTION workforce.guard_order_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD."status" <> 'DRAFT' OR OLD."firstPublishedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'Only never-published drafts can be deleted' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    ELSIF TG_OP = 'INSERT' THEN
        IF EXISTS (SELECT FROM workforce."WorkOrderHistory" WHERE "referenceNumber" = NEW."referenceNumber") THEN
            RAISE EXCEPTION 'Reference already issued' USING ERRCODE = '23505';
        END IF;
        IF NEW."executionStatus" IS NOT NULL OR NEW."submissionNumber" <> 0
            OR NEW."responses" IS NOT NULL OR NEW."draftSavedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'Execution requires an existing assignment' USING ERRCODE = '23514';
        END IF;
    ELSIF NEW."id" <> OLD."id" OR NEW."referenceNumber" <> OLD."referenceNumber"
        OR (OLD."firstPublishedAt" IS NOT NULL AND NEW."firstPublishedAt" IS DISTINCT FROM OLD."firstPublishedAt") THEN
        RAISE EXCEPTION 'Order identity and first publication are permanent' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER order_identity BEFORE INSERT OR UPDATE OR DELETE ON "WorkOrder"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_order_identity();

-- Handover preserves saved work. Only the incoming worker's travel and start times reset.
CREATE FUNCTION workforce.guard_handover() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    worker_changed boolean := OLD."assignedToId" IS DISTINCT FROM NEW."assignedToId";
BEGIN
    IF (worker_changed AND OLD."reviewerId" IS DISTINCT FROM NEW."reviewerId")
       OR (NEW."responses", NEW."draftSavedAt", NEW."draftSavedById", NEW."submittedAt", NEW."submissionNumber")
          IS DISTINCT FROM
          (OLD."responses", OLD."draftSavedAt", OLD."draftSavedById", OLD."submittedAt", OLD."submissionNumber") THEN
        RAISE EXCEPTION 'Invalid assignment change' USING ERRCODE = '23514';
    END IF;
    IF (CASE WHEN worker_changed THEN OLD."assignedToId" ELSE OLD."reviewerId" END) IS NOT NULL
       AND (NEW."revision" <> OLD."revision" + 1 OR NOT EXISTS (
           SELECT FROM workforce."User" WHERE id = NEW."updatedBy" AND role = 'ADMIN' AND "isActive")) THEN
        RAISE EXCEPTION 'Invalid administrator handover' USING ERRCODE = '23514';
    END IF;
    IF worker_changed THEN
        IF NEW."startedAt" IS NOT NULL OR NEW."enRouteAt" IS NOT NULL
           OR NEW."executionStatus" IS DISTINCT FROM
              (CASE WHEN OLD."executionStatus" IN ('EN_ROUTE','IN_PROGRESS') THEN NULL ELSE OLD."executionStatus" END)
           OR (NEW."assignedToId" IS NOT NULL AND NOT EXISTS (
               SELECT FROM workforce."User" WHERE id = NEW."assignedToId" AND role = 'WORKER' AND "isActive")) THEN
            RAISE EXCEPTION 'Invalid worker handover' USING ERRCODE = '23514';
        END IF;
    ELSIF OLD."executionStatus" IS NULL OR OLD."executionStatus" NOT IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED')
       OR NEW."executionStatus"::text IS DISTINCT FROM
          (CASE WHEN OLD."executionStatus" = 'REVISION_REQUESTED' THEN 'REVISION_REQUESTED'
               WHEN NEW."reviewerId" IS NULL THEN 'AWAITING_REVIEW' ELSE 'UNDER_REVIEW' END)
       OR (NEW."reviewerId" IS NOT NULL AND (
            (NEW."reviewerClaimedAt" >= OLD."submittedAt") IS NOT TRUE OR NOT EXISTS (
            SELECT FROM workforce."User" WHERE id = NEW."reviewerId" AND role = 'REVIEWER' AND "isActive"))) THEN
        RAISE EXCEPTION 'Invalid reviewer handover' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER order_handover BEFORE UPDATE ON "WorkOrder"
FOR EACH ROW WHEN (OLD."assignedToId" IS DISTINCT FROM NEW."assignedToId"
                OR OLD."reviewerId" IS DISTINCT FROM NEW."reviewerId")
EXECUTE FUNCTION workforce.guard_handover();

-- Match the execution rules after the SQLite amendments migration. A counter-only
-- change belongs to the submission snapshot trigger in 4C.4.
CREATE FUNCTION workforce.guard_execution() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    same_worker boolean := OLD."assignedToId" IS NOT DISTINCT FROM NEW."assignedToId";
    same_reviewer boolean := OLD."reviewerId" IS NOT DISTINCT FROM NEW."reviewerId";
    same_deadline boolean := OLD.priority = NEW.priority AND OLD."dueDate" IS NOT DISTINCT FROM NEW."dueDate";
    answers_changed boolean := (OLD.responses, OLD."draftSavedAt") IS DISTINCT FROM (NEW.responses, NEW."draftSavedAt");
    submitted boolean := NEW."submittedAt" IS DISTINCT FROM OLD."submittedAt";
BEGIN
    IF OLD."executionStatus" = 'COMPLETED'
       OR (OLD.status = 'PUBLISHED' AND OLD."templateVersionId" <> NEW."templateVersionId")
       OR ((OLD.status, OLD.title, OLD.instructions, OLD."targetAsset", OLD.location, OLD.latitude,
            OLD.longitude, OLD."publishedAt", OLD."createdAt", OLD."createdBy") IS DISTINCT FROM
           (NEW.status, NEW.title, NEW.instructions, NEW."targetAsset", NEW.location, NEW.latitude,
            NEW.longitude, NEW."publishedAt", NEW."createdAt", NEW."createdBy")
           AND EXISTS (SELECT FROM workforce."WorkOrderAssignment" WHERE "workOrderId" = OLD.id)) THEN
        RAISE EXCEPTION 'Protected work order fields' USING ERRCODE = '23514';
    END IF;

    IF (same_worker AND (
           OLD."claimedAt" IS DISTINCT FROM NEW."claimedAt"
           OR ((OLD."enRouteAt" IS NOT NULL OR OLD."startedAt" IS NOT NULL OR OLD."submittedAt" IS NOT NULL)
               AND OLD."enRouteAt" IS DISTINCT FROM NEW."enRouteAt")
           OR ((OLD."startedAt" IS NOT NULL OR OLD."submittedAt" IS NOT NULL)
               AND OLD."startedAt" IS DISTINCT FROM NEW."startedAt")))
       OR (same_reviewer AND NEW."reviewerClaimedAt" IS DISTINCT FROM OLD."reviewerClaimedAt")
       OR (OLD."draftSavedAt" IS NOT NULL AND (NEW."draftSavedAt" >= OLD."draftSavedAt") IS NOT TRUE)
       OR (NEW."draftSavedAt" IS DISTINCT FROM OLD."draftSavedAt" AND
           (NEW."draftSavedAt" >= coalesce(NEW."startedAt", NEW."claimedAt")) IS NOT TRUE)
       OR (submitted AND (NEW."assignedToId" IS NULL OR
           (NEW."submittedAt" >= coalesce(NEW."draftSavedAt", NEW."claimedAt")) IS NOT TRUE))
       OR (OLD."executionStatus" = 'IN_PROGRESS' AND NEW."executionStatus" = 'AWAITING_REVIEW'
           AND (NEW."submittedAt" >= OLD."startedAt") IS NOT TRUE) THEN
        RAISE EXCEPTION 'Invalid execution time' USING ERRCODE = '23514';
    END IF;

    IF ((NEW."executionStatus" IS NULL OR NEW."executionStatus" = 'EN_ROUTE')
          AND (answers_changed OR NEW."draftSavedById" IS DISTINCT FROM OLD."draftSavedById"))
       OR (NEW."draftSavedById" IS DISTINCT FROM OLD."draftSavedById"
          AND NEW."draftSavedById" IS DISTINCT FROM NEW."assignedToId")
       OR (OLD."executionStatus" IN ('AWAITING_REVIEW','UNDER_REVIEW') AND (answers_changed OR submitted))
       OR (OLD."executionStatus" IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED')
          AND NEW.revision <> OLD.revision + 1) THEN
        RAISE EXCEPTION 'Invalid response or review revision' USING ERRCODE = '23514';
    END IF;

    IF (same_deadline AND same_worker AND same_reviewer AND NEW."executionStatus" = 'AWAITING_REVIEW'
          AND (OLD."executionStatus" IN ('IN_PROGRESS','REVISION_REQUESTED')) IS NOT TRUE)
       OR (same_deadline AND same_worker AND OLD."executionStatus" = 'AWAITING_REVIEW'
          AND NEW."executionStatus" IS DISTINCT FROM 'UNDER_REVIEW')
       OR (NEW."executionStatus" = 'UNDER_REVIEW'
          AND (OLD."executionStatus" IN ('AWAITING_REVIEW','UNDER_REVIEW','REVISION_REQUESTED')) IS NOT TRUE)
       OR (OLD."executionStatus" = 'REVISION_REQUESTED' AND (
          NEW."executionStatus" IS NULL
          OR NEW."executionStatus" NOT IN ('REVISION_REQUESTED','UNDER_REVIEW','AWAITING_REVIEW')
          OR (NEW."executionStatus" = 'REVISION_REQUESTED' AND submitted)
          OR NEW."submittedAt" < OLD."submittedAt"
          OR (same_worker AND NEW."assignedToId" IS NULL AND (answers_changed OR submitted)))) THEN
        RAISE EXCEPTION 'Invalid review transition' USING ERRCODE = '23514';
    END IF;

    IF NEW."executionStatus" IN ('REVISION_REQUESTED','COMPLETED')
       AND NEW."executionStatus" IS DISTINCT FROM OLD."executionStatus"
       AND (OLD."executionStatus" IS DISTINCT FROM 'UNDER_REVIEW' OR NOT EXISTS (
           SELECT FROM workforce."WorkOrderSubmission" s
           JOIN workforce."WorkOrderReview" r ON r."submissionId" = s.id
           WHERE s."workOrderId" = OLD.id AND s.number = OLD."submissionNumber" AND r."finalizedAt" IS NOT NULL
             AND ((NEW."executionStatus" = 'COMPLETED' AND r.decision = 'APPROVE' AND NEW."completedAt" = r."finalizedAt")
               OR (NEW."executionStatus" = 'REVISION_REQUESTED' AND r.decision = 'REQUEST_REVISION')))) THEN
        RAISE EXCEPTION 'A matching finalized decision is required' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER order_execution BEFORE UPDATE OF
    "draftSavedById", "executionStatus", status, "assignedToId", "claimedAt", "templateVersionId",
    "enRouteAt", "startedAt", "draftSavedAt", "submittedAt", responses, "reviewerId", "reviewerClaimedAt",
    "completedAt", revision, title, instructions, "targetAsset", location, latitude, longitude, "dueDate",
    priority, "updatedAt", "updatedBy", id, "referenceNumber", "publishedAt", "firstPublishedAt", "createdAt", "createdBy"
ON "WorkOrder" FOR EACH ROW WHEN (NEW."cancelledAt" IS NULL)
EXECUTE FUNCTION workforce.guard_execution();

-- Assignment periods are derived from ownership, never created by application writes.
ALTER TABLE "WorkOrderAssignment"
    ADD CONSTRAINT assignment_travel CHECK (role = 'WORKER' OR ("enRouteAt" IS NULL AND "startedAt" IS NULL)),
    ADD CONSTRAINT assignment_end CHECK (
        ("endedAt" IS NULL) = ("endReason" IS NULL) AND ("endedAt" IS NULL) = ("endedById" IS NULL)
        AND ("endedAt" IS NULL OR "endedAt" >= coalesce("startedAt", "enRouteAt", "assignedAt")));

CREATE UNIQUE INDEX assignment_open ON "WorkOrderAssignment" ("workOrderId", role) WHERE "endedAt" IS NULL;

CREATE FUNCTION workforce.guard_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Assignment history is permanent' USING ERRCODE = '23514';
    ELSIF TG_OP = 'INSERT' THEN
        IF NEW."endedAt" IS NOT NULL OR NOT EXISTS (
            SELECT FROM workforce."WorkOrder" WHERE id = NEW."workOrderId" AND "completedAt" IS NULL
            AND ((NEW.role = 'WORKER' AND "assignedToId" = NEW."userId" AND "claimedAt" = NEW."assignedAt")
              OR (NEW.role = 'REVIEWER' AND "reviewerId" = NEW."userId" AND "reviewerClaimedAt" = NEW."assignedAt"))) THEN
            RAISE EXCEPTION 'Invalid assignment period' USING ERRCODE = '23514';
        END IF;
    ELSIF OLD."endedAt" IS NOT NULL
       OR (NEW.id, NEW."workOrderId", NEW.role, NEW."userId", NEW."assignedAt", NEW."assignedById")
          IS DISTINCT FROM (OLD.id, OLD."workOrderId", OLD.role, OLD."userId", OLD."assignedAt", OLD."assignedById")
       OR (NEW."endedAt" IS NOT NULL AND
           (NEW."enRouteAt", NEW."startedAt") IS DISTINCT FROM (OLD."enRouteAt", OLD."startedAt"))
       OR NOT EXISTS (
           SELECT FROM workforce."WorkOrder" w WHERE w.id = OLD."workOrderId" AND
           CASE WHEN NEW."endedAt" IS NULL THEN OLD.role = 'WORKER' AND w."assignedToId" = OLD."userId"
                    AND (w."enRouteAt", w."startedAt") IS NOT DISTINCT FROM (NEW."enRouteAt", NEW."startedAt")
                ELSE w."completedAt" IS NOT NULL
                    OR (CASE OLD.role WHEN 'WORKER' THEN w."assignedToId" ELSE w."reviewerId" END) IS DISTINCT FROM OLD."userId"
                    OR (NEW."endReason" = 'CANCELLED' AND NEW."endedAt" = w."cancelledAt" AND NEW."endedById" = w."updatedBy")
           END) THEN
        RAISE EXCEPTION 'Invalid assignment update' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER assignment_guard BEFORE INSERT OR UPDATE OR DELETE ON "WorkOrderAssignment"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_assignment();

CREATE FUNCTION workforce.record_assignments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    worker_changed boolean := OLD."assignedToId" IS DISTINCT FROM NEW."assignedToId";
    reviewer_changed boolean := OLD."reviewerId" IS DISTINCT FROM NEW."reviewerId";
BEGIN
    IF TG_OP = 'UPDATE' THEN
        UPDATE workforce."WorkOrderAssignment"
        SET "endedAt" = coalesce(NEW."completedAt", NEW."updatedAt"),
            "endedById" = CASE WHEN NEW."completedAt" IS NOT NULL THEN NEW."reviewerId" ELSE NEW."updatedBy" END,
            "endReason" = (CASE WHEN NEW."completedAt" IS NOT NULL THEN 'COMPLETED'
                WHEN (CASE role WHEN 'WORKER' THEN NEW."assignedToId" ELSE NEW."reviewerId" END) IS NULL
                THEN 'RELEASED' ELSE 'REASSIGNED' END)::workforce."AssignmentEnd"
        WHERE "workOrderId" = NEW.id AND "endedAt" IS NULL
          AND (NEW."completedAt" IS NOT NULL OR (role = 'WORKER' AND worker_changed)
               OR (role = 'REVIEWER' AND reviewer_changed));

        UPDATE workforce."WorkOrderAssignment"
        SET "enRouteAt" = NEW."enRouteAt", "startedAt" = NEW."startedAt"
        WHERE "workOrderId" = NEW.id AND "endedAt" IS NULL AND role = 'WORKER'
          AND ("enRouteAt", "startedAt") IS DISTINCT FROM (NEW."enRouteAt", NEW."startedAt");
    END IF;

    IF worker_changed AND NEW."assignedToId" IS NOT NULL THEN
        INSERT INTO workforce."WorkOrderAssignment" (id, "workOrderId", role, "userId", "assignedAt", "assignedById")
        VALUES (gen_random_uuid()::text, NEW.id, 'WORKER', NEW."assignedToId", NEW."claimedAt",
            CASE WHEN OLD."assignedToId" IS NULL THEN NEW."assignedToId" ELSE NEW."updatedBy" END);
    END IF;
    IF reviewer_changed AND NEW."reviewerId" IS NOT NULL THEN
        INSERT INTO workforce."WorkOrderAssignment" (id, "workOrderId", role, "userId", "assignedAt", "assignedById")
        VALUES (gen_random_uuid()::text, NEW.id, 'REVIEWER', NEW."reviewerId", NEW."reviewerClaimedAt",
            CASE WHEN OLD."reviewerId" IS NULL THEN NEW."reviewerId" ELSE NEW."updatedBy" END);
    END IF;
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION workforce.record_assignments() FROM PUBLIC;
CREATE TRIGGER assignment_period AFTER INSERT OR UPDATE OF
    "assignedToId", "reviewerId", "enRouteAt", "startedAt", "completedAt" ON "WorkOrder"
FOR EACH ROW EXECUTE FUNCTION workforce.record_assignments();

-- Request identity and resolution.
CREATE UNIQUE INDEX request_pending ON "WorkOrderAssignmentRequest" ("workOrderId", role) WHERE status = 'PENDING';

ALTER TABLE "WorkOrderAssignmentRequest"
    ADD CONSTRAINT request_reason CHECK (length(btrim(reason, E' \t\n\r')) > 0 AND length(reason) <= 2000),
    ADD CONSTRAINT request_nomination CHECK ("nominatedUserId" IS NULL OR
        (type = 'REASSIGNMENT' AND "nominatedUserId" <> "requestedById")),
    ADD CONSTRAINT request_replacement CHECK (
        ("replacementId" IS NOT NULL) = (status = 'APPROVED' AND type = 'REASSIGNMENT')
        AND ("replacementId" IS NULL OR "replacementId" <> "requestedById")),
    ADD CONSTRAINT request_resolution CHECK (
        (status = 'PENDING') = ("resolvedAt" IS NULL)
        AND ("resolvedAt" IS NULL) = ("resolvedById" IS NULL)
        AND ("resolvedAt" IS NULL) = ("resolutionReason" IS NULL)
        AND ("resolvedAt" IS NULL OR ("resolvedAt" >= "requestedAt"
             AND length(btrim("resolutionReason", E' \t\n\r')) > 0 AND length("resolutionReason") <= 2000)));

CREATE FUNCTION workforce.guard_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Assignment requests are permanent' USING ERRCODE = '23514';
    ELSIF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'PENDING' OR NOT EXISTS (
            SELECT FROM workforce."WorkOrderAssignment" a JOIN workforce."User" u ON u.id = a."userId"
            WHERE a.id = NEW."assignmentId" AND a."workOrderId" = NEW."workOrderId" AND a.role = NEW.role
              AND a."userId" = NEW."requestedById" AND a."endedAt" IS NULL AND u."isActive"
              AND u.role::text = a.role::text AND NEW."requestedAt" >= a."assignedAt") THEN
            RAISE EXCEPTION 'Invalid assignment request' USING ERRCODE = '23514';
        END IF;
    ELSIF OLD.status <> 'PENDING' OR NEW.status = 'PENDING'
       OR (NEW.id, NEW."workOrderId", NEW."assignmentId", NEW.role, NEW.type, NEW."requestedById",
           NEW."requestedAt", NEW.reason, NEW."creationRequestId", NEW."nominatedUserId")
          IS DISTINCT FROM
          (OLD.id, OLD."workOrderId", OLD."assignmentId", OLD.role, OLD.type, OLD."requestedById",
           OLD."requestedAt", OLD.reason, OLD."creationRequestId", OLD."nominatedUserId")
       OR (NEW.status = 'WITHDRAWN' AND NEW."resolvedById" <> OLD."requestedById")
       OR (NEW.status IN ('APPROVED','REJECTED') AND NOT EXISTS (
           SELECT FROM workforce."User" WHERE id = NEW."resolvedById" AND role = 'ADMIN' AND "isActive"))
       OR (NEW.status <> 'INVALIDATED' AND EXISTS (
           SELECT FROM workforce."WorkOrderAssignment" WHERE id = OLD."assignmentId" AND "endedAt" IS NOT NULL)) THEN
        RAISE EXCEPTION 'Invalid request resolution' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER request_guard BEFORE INSERT OR UPDATE OR DELETE ON "WorkOrderAssignmentRequest"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_request();

ALTER TABLE "WorkOrderHistory"
    ADD CONSTRAINT history_revision CHECK (revision >= 0),
    ADD CONSTRAINT history_creation CHECK ((event = 'CREATED') = ("creationRequestId" IS NOT NULL)),
    ADD CONSTRAINT history_workload CHECK (
        (event <> 'WORKLOAD_THRESHOLD_EXCEEDED' AND "activeWorkload" IS NULL AND "recommendedWorkload" IS NULL)
        OR (event = 'WORKLOAD_THRESHOLD_EXCEEDED' AND "activeWorkload" IS NOT NULL
            AND "recommendedWorkload" IS NOT NULL AND "recommendedWorkload" > 0
            AND "activeWorkload" = "recommendedWorkload" + 1)),
    ADD CONSTRAINT history_assignment CHECK (
        (NOT starts_with(event::text, 'ASSIGNMENT_') OR "assignmentId" IS NOT NULL)
        AND (NOT starts_with(event::text, 'ASSIGNMENT_REQUEST') OR "assignmentRequestId" IS NOT NULL)
        AND (event NOT IN ('ASSIGNMENT_RELEASED','ASSIGNMENT_REASSIGNED')
             OR length(btrim(coalesce("assignmentReason", ''))) BETWEEN 1 AND 2000));

CREATE FUNCTION workforce.guard_assignment_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW."assignmentId" IS NOT NULL AND NOT EXISTS (
        SELECT FROM workforce."WorkOrderAssignment"
        WHERE id = NEW."assignmentId" AND "workOrderId" = NEW."workOrderId"))
       OR (NEW."assignmentRequestId" IS NOT NULL AND NOT EXISTS (
        SELECT FROM workforce."WorkOrderAssignmentRequest"
        WHERE id = NEW."assignmentRequestId" AND "assignmentId" = NEW."assignmentId")) THEN
        RAISE EXCEPTION 'Invalid assignment history link' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER history_assignment_scope BEFORE INSERT ON "WorkOrderHistory"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_assignment_history();

COMMIT;
