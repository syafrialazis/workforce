BEGIN;
SET LOCAL search_path TO "workforce";

-- Administrative changes preserve every field outside the explicit allowlists.
CREATE FUNCTION workforce.guard_administration() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    allowed workforce."WorkOrder"%ROWTYPE;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."cancelledAt" IS NOT NULL THEN
            RAISE EXCEPTION 'Cannot create cancelled work' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF OLD."cancelledAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Cancelled work is read-only' USING ERRCODE = '23514';
    END IF;

    allowed := OLD;
    IF NEW."cancelledAt" IS NOT NULL THEN
        allowed."cancelledAt" := NEW."cancelledAt";
    ELSIF OLD.status = 'PUBLISHED' AND
        (NEW.title, NEW.instructions, NEW."targetAsset", NEW.location, NEW.latitude, NEW.longitude, NEW.priority, NEW."dueDate")
        IS DISTINCT FROM
        (OLD.title, OLD.instructions, OLD."targetAsset", OLD.location, OLD.latitude, OLD.longitude, OLD.priority, OLD."dueDate") THEN
        -- The execution guard also freezes descriptive fields after assignment.
        allowed.title := NEW.title;
        allowed.instructions := NEW.instructions;
        allowed."targetAsset" := NEW."targetAsset";
        allowed.location := NEW.location;
        allowed.latitude := NEW.latitude;
        allowed.longitude := NEW.longitude;
        allowed.priority := NEW.priority;
        allowed."dueDate" := NEW."dueDate";
    ELSE
        RETURN NEW;
    END IF;

    allowed.revision := OLD.revision + 1;
    allowed."updatedBy" := NEW."updatedBy";
    allowed."updatedAt" := NEW."updatedAt";
    IF OLD.status <> 'PUBLISHED' OR OLD."completedAt" IS NOT NULL OR NEW IS DISTINCT FROM allowed
       OR NOT EXISTS (SELECT FROM workforce."User" WHERE id = NEW."updatedBy" AND "isActive" AND role = 'ADMIN') THEN
        RAISE EXCEPTION 'Invalid cancellation or amendment' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER order_administration BEFORE INSERT OR UPDATE ON "WorkOrder"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_administration();

CREATE FUNCTION workforce.close_cancelled_assignments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    UPDATE workforce."WorkOrderAssignment"
    SET "endedAt" = NEW."cancelledAt", "endedById" = NEW."updatedBy", "endReason" = 'CANCELLED'
    WHERE "workOrderId" = NEW.id AND "endedAt" IS NULL;
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION workforce.close_cancelled_assignments() FROM PUBLIC;
CREATE TRIGGER cancellation_periods AFTER UPDATE OF "cancelledAt" ON "WorkOrder"
FOR EACH ROW WHEN (NEW."cancelledAt" IS NOT NULL)
EXECUTE FUNCTION workforce.close_cancelled_assignments();

CREATE FUNCTION workforce.guard_new_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT FROM workforce."WorkOrder" WHERE id = NEW."workOrderId" AND "cancelledAt" IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot assign cancelled work' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER assignment_cancellation BEFORE INSERT ON "WorkOrderAssignment"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_new_assignment();

-- Evidence metadata is immutable. Replacing an attachment changes the current
-- link only. The existing submission FK protects previously submitted bytes.
ALTER TABLE "WorkOrderEvidence"
    ADD CONSTRAINT evidence_media CHECK ("mediaType" IN ('image/jpeg','image/png','application/pdf','image/heic')),
    ADD CONSTRAINT evidence_size CHECK ("sizeBytes" BETWEEN 1 AND 10485760),
    ADD CONSTRAINT evidence_digest CHECK (sha256 ~ '^[a-f0-9]{64}$');

CREATE FUNCTION workforce.reject_sealed_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Sealed record cannot be changed' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER evidence_immutable BEFORE UPDATE ON "WorkOrderEvidence"
FOR EACH ROW EXECUTE FUNCTION workforce.reject_sealed_change();
CREATE TRIGGER current_evidence_immutable BEFORE UPDATE ON "WorkOrderCurrentEvidence"
FOR EACH ROW EXECUTE FUNCTION workforce.reject_sealed_change();

-- Serialize attachment changes with submission and cancellation on the parent row.
CREATE FUNCTION workforce.guard_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    order_id text;
    worker_id text;
BEGIN
    order_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."workOrderId" ELSE NEW."workOrderId" END;
    SELECT "assignedToId" INTO worker_id FROM workforce."WorkOrder"
    WHERE id = order_id AND "cancelledAt" IS NULL AND "executionStatus" IN ('IN_PROGRESS','REVISION_REQUESTED')
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Evidence is not editable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF TG_TABLE_NAME = 'WorkOrderEvidence' THEN
        IF NEW."uploadedBy" IS DISTINCT FROM worker_id THEN
            RAISE EXCEPTION 'Invalid evidence owner' USING ERRCODE = '23514';
        END IF;
    ELSIF NOT EXISTS (SELECT FROM workforce."WorkOrderEvidence"
        WHERE id = NEW."evidenceId" AND "workOrderId" = order_id AND "fieldId" = NEW."fieldId") THEN
        RAISE EXCEPTION 'Invalid current evidence' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER evidence_edit BEFORE INSERT OR DELETE ON "WorkOrderEvidence"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_evidence();
CREATE TRIGGER current_evidence_edit BEFORE INSERT OR DELETE ON "WorkOrderCurrentEvidence"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_evidence();

CREATE FUNCTION workforce.attach_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    INSERT INTO workforce."WorkOrderCurrentEvidence" ("workOrderId","fieldId","evidenceId")
    VALUES (NEW."workOrderId", NEW."fieldId", NEW.id);
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION workforce.attach_evidence() FROM PUBLIC;
CREATE TRIGGER evidence_attach AFTER INSERT ON "WorkOrderEvidence"
FOR EACH ROW EXECUTE FUNCTION workforce.attach_evidence();

-- Insert the attempt and current evidence before sealing them with the counter.
CREATE UNIQUE INDEX submission_revision ON "WorkOrderSubmission" ("workOrderId", revision);

CREATE FUNCTION workforce.guard_submission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM workforce."WorkOrder" w
        WHERE w.id = NEW."workOrderId" AND w."cancelledAt" IS NULL
          AND w."submissionNumber" + 1 = NEW.number
          AND (w."executionStatus" = 'AWAITING_REVIEW'
               OR (w."executionStatus" = 'UNDER_REVIEW' AND w."submissionNumber" > 0))
          AND w."assignedToId" = NEW."submittedBy" AND w.revision = NEW.revision
          AND w."submittedAt" = NEW."submittedAt" AND w.responses = NEW.responses
          AND w."templateVersionId" = NEW."templateVersionId"
          AND (w."submissionNumber" = 0 OR EXISTS (
              SELECT FROM workforce."WorkOrderSubmission" s
              JOIN workforce."WorkOrderReview" r ON r."submissionId" = s.id
              WHERE s."workOrderId" = w.id AND s.number = w."submissionNumber"
                AND r.decision = 'REQUEST_REVISION' AND r."finalizedAt" <= NEW."submittedAt"))) THEN
        RAISE EXCEPTION 'Invalid submission snapshot' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER submission_insert BEFORE INSERT ON "WorkOrderSubmission"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_submission();
CREATE TRIGGER submission_immutable BEFORE UPDATE OR DELETE ON "WorkOrderSubmission"
FOR EACH ROW EXECUTE FUNCTION workforce.reject_sealed_change();

CREATE FUNCTION workforce.guard_submitted_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM workforce."WorkOrderSubmission" s
        JOIN workforce."WorkOrder" w ON w.id = s."workOrderId"
        JOIN workforce."WorkOrderCurrentEvidence" c ON c."workOrderId" = w.id
        WHERE s.id = NEW."submissionId" AND s.number = w."submissionNumber" + 1
          AND w."cancelledAt" IS NULL AND c."fieldId" = NEW."fieldId" AND c."evidenceId" = NEW."evidenceId") THEN
        RAISE EXCEPTION 'Invalid or sealed evidence link' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER submitted_file_insert BEFORE INSERT ON "WorkOrderSubmissionEvidence"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_submitted_file();
CREATE TRIGGER submitted_file_immutable BEFORE UPDATE OR DELETE ON "WorkOrderSubmissionEvidence"
FOR EACH ROW EXECUTE FUNCTION workforce.reject_sealed_change();

CREATE FUNCTION workforce.guard_submission_counter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."submissionNumber" <> OLD."submissionNumber" + 1 OR NOT EXISTS (
        SELECT FROM workforce."WorkOrderSubmission"
        WHERE "workOrderId" = NEW.id AND number = NEW."submissionNumber" AND revision = NEW.revision) THEN
        RAISE EXCEPTION 'Invalid submission number' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER submission_counter BEFORE UPDATE OF "submissionNumber" ON "WorkOrder"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_submission_counter();

CREATE FUNCTION workforce.capture_submission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    snapshot_id text := gen_random_uuid()::text;
BEGIN
    INSERT INTO workforce."WorkOrderSubmission"
        (id, "workOrderId", number, "templateVersionId", responses, "submittedBy", "submittedAt", revision)
    VALUES (snapshot_id, NEW.id, NEW."submissionNumber" + 1, NEW."templateVersionId",
            NEW.responses, NEW."assignedToId", NEW."submittedAt", NEW.revision);

    INSERT INTO workforce."WorkOrderSubmissionEvidence" ("submissionId", "fieldId", "evidenceId")
    SELECT snapshot_id, "fieldId", "evidenceId" FROM workforce."WorkOrderCurrentEvidence"
    WHERE "workOrderId" = NEW.id;

    -- Only the counter changes. This cannot fire the executionStatus trigger again.
    UPDATE workforce."WorkOrder" SET "submissionNumber" = "submissionNumber" + 1 WHERE id = NEW.id;
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION workforce.capture_submission() FROM PUBLIC;
CREATE TRIGGER snapshot_submission AFTER UPDATE OF "executionStatus" ON "WorkOrder"
FOR EACH ROW WHEN (
    (OLD."executionStatus" = 'IN_PROGRESS' AND NEW."executionStatus" = 'AWAITING_REVIEW')
    OR (OLD."executionStatus" = 'REVISION_REQUESTED' AND NEW."executionStatus" IN ('UNDER_REVIEW','AWAITING_REVIEW')))
EXECUTE FUNCTION workforce.capture_submission();

-- Keep original review attribution across handovers. The current reviewer
-- supplies the latest draft or final decision.
ALTER TABLE "WorkOrderReview"
    ADD CONSTRAINT review_draft_actor CHECK (("draftSavedAt" IS NULL) = ("draftSavedById" IS NULL)),
    ADD CONSTRAINT review_final_actor CHECK (("finalizedAt" IS NULL) = ("finalizedById" IS NULL)),
    ADD CONSTRAINT review_comments CHECK (jsonb_typeof("fieldComments") = 'object'),
    ADD CONSTRAINT review_remarks CHECK (length(remarks) <= 5000),
    ADD CONSTRAINT review_decision CHECK ("finalizedAt" IS NULL OR (decision IS NOT NULL AND
        (decision <> 'REQUEST_REVISION' OR length(btrim(coalesce(remarks, ''), E' \t\n\r')) > 0)));

CREATE FUNCTION workforce.guard_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    actor text := coalesce(NEW."finalizedById", NEW."draftSavedById");
    fields jsonb;
    comment_bytes bigint;
    valid_comments boolean;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."reviewerId" IS DISTINCT FROM actor THEN
            RAISE EXCEPTION 'Invalid first reviewer' USING ERRCODE = '23514';
        END IF;
    ELSIF OLD."finalizedAt" IS NOT NULL
       OR (NEW.id, NEW."submissionId", NEW."reviewerId", NEW."createdAt") IS DISTINCT FROM
          (OLD.id, OLD."submissionId", OLD."reviewerId", OLD."createdAt")
       OR (NEW."finalizedAt" IS NOT NULL AND (NEW."draftSavedById", NEW."draftSavedAt")
           IS DISTINCT FROM (OLD."draftSavedById", OLD."draftSavedAt")) THEN
        RAISE EXCEPTION 'Invalid review change' USING ERRCODE = '23514';
    END IF;

    SELECT v.definition->'fields' INTO fields
    FROM workforce."WorkOrderSubmission" s
    JOIN workforce."WorkOrder" w ON w.id = s."workOrderId"
    JOIN workforce."User" u ON u.id = w."reviewerId"
    JOIN workforce."WorkOrderTemplateVersion" v ON v.id = s."templateVersionId"
    WHERE s.id = NEW."submissionId" AND w."submissionNumber" = s.number
      AND w."executionStatus" = 'UNDER_REVIEW' AND w."cancelledAt" IS NULL
      AND u.id = actor AND u.role = 'REVIEWER' AND u."isActive"
      AND (NEW."finalizedAt" IS NULL OR (NEW."finalizedAt" >= s."submittedAt"
           AND NEW."finalizedAt" >= w."reviewerClaimedAt"))
    FOR UPDATE OF w;
    IF NOT FOUND OR jsonb_typeof(NEW."fieldComments") IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid review attempt' USING ERRCODE = '23514';
    END IF;

    -- Count the compact JSON representation, including quotes and separators.
    SELECT coalesce(1 + sum(octet_length(to_json(c.key)::text) + octet_length(c.value::text) + 2), 2),
           bool_and(jsonb_typeof(c.value) = 'string' AND length(c.value #>> '{}') <= 2000
               AND EXISTS (SELECT FROM jsonb_array_elements(fields) f WHERE f->>'id' = c.key))
    INTO comment_bytes, valid_comments
    FROM jsonb_each(NEW."fieldComments") c;
    IF comment_bytes > 262144 OR valid_comments IS FALSE THEN
        RAISE EXCEPTION 'Invalid review field comments' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER review_write BEFORE INSERT OR UPDATE ON "WorkOrderReview"
FOR EACH ROW EXECUTE FUNCTION workforce.guard_review();
CREATE TRIGGER review_permanent BEFORE DELETE ON "WorkOrderReview"
FOR EACH ROW EXECUTE FUNCTION workforce.reject_sealed_change();

-- Link audit events before insertion so no subsequent history update is needed.
ALTER TABLE "WorkOrderHistory"
    ADD CONSTRAINT history_evidence CHECK (
        (event IN ('EVIDENCE_ADDED','EVIDENCE_REPLACED','EVIDENCE_REMOVED')) = ("fieldId" IS NOT NULL)),
    ADD CONSTRAINT history_administration CHECK (event NOT IN ('CANCELLED','AMENDED') OR
        (length(btrim(coalesce("administrativeReason", ''))) BETWEEN 1 AND 2000 AND "administrativeDetails" IS NOT NULL));

CREATE FUNCTION workforce.link_submission_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.event IN ('SUBMITTED_FOR_REVIEW','RESUBMITTED_FOR_REVIEW') AND NEW."submissionId" IS NULL THEN
        SELECT id INTO NEW."submissionId" FROM workforce."WorkOrderSubmission"
        WHERE "workOrderId" = NEW."workOrderId" AND revision = NEW.revision;
    END IF;
    IF NEW."submissionId" IS NOT NULL AND NOT EXISTS (
        SELECT FROM workforce."WorkOrderSubmission"
        WHERE id = NEW."submissionId" AND "workOrderId" = NEW."workOrderId") THEN
        RAISE EXCEPTION 'Submission belongs to another work order' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER history_submission_scope BEFORE INSERT ON "WorkOrderHistory"
FOR EACH ROW EXECUTE FUNCTION workforce.link_submission_history();

COMMIT;
