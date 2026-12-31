-- Run as the migration owner only on an isolated PostgreSQL test database.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO "workforce";

DO $$
DECLARE
    actor TEXT := gen_random_uuid()::text;
    first_id TEXT := gen_random_uuid()::text;
    second_id TEXT := gen_random_uuid()::text;
    version_id TEXT := gen_random_uuid()::text;
    current_version INTEGER;
BEGIN
    INSERT INTO "User" ("id", "email", "name", "passwordHash", "updatedAt")
    VALUES (actor, actor || '@example.invalid', 'Test', 'unused', now());
    BEGIN
        UPDATE "User" SET "email" = 'UPPER@example.invalid' WHERE "id" = actor;
        RAISE EXCEPTION 'Unnormalized email accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    UPDATE "User" SET "role" = 'REVIEWER' WHERE "id" = actor;
    UPDATE "User" SET "passwordHash" = 'changed' WHERE "id" = actor;
    UPDATE "User" SET "isActive" = false WHERE "id" = actor;
    UPDATE "User" SET "isActive" = false WHERE "id" = actor
        RETURNING "sessionVersion" INTO STRICT current_version;
    IF current_version <> 3 THEN RAISE EXCEPTION 'Incorrect session revocation'; END IF;
    UPDATE "User" SET "isActive" = true, "sessionVersion" = "sessionVersion" + 1
        WHERE "id" = actor RETURNING "sessionVersion" INTO STRICT current_version;
    IF current_version <> 4 THEN RAISE EXCEPTION 'Double revocation'; END IF;

    INSERT INTO "WorkOrderTemplate" ("id", "publishedNameKey", "draftNameKey", "draftName",
        "draftDefinition", "updatedAt", "createdBy", "updatedBy")
    VALUES (first_id, 'alpha', 'alpha', 'Alpha', '{}', now(), actor, actor),
           (second_id, NULL, 'beta', 'Beta', '{}', now(), actor, actor);
    BEGIN
        UPDATE "WorkOrderTemplate" SET "draftName" = NULL WHERE "id" = first_id;
        RAISE EXCEPTION 'Incomplete draft accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE "WorkOrderTemplate" SET "publishedNameKey" = 'beta' WHERE "id" = first_id;
        RAISE EXCEPTION 'Reserved draft name accepted for publication';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    UPDATE "WorkOrderTemplate" SET "draftNameKey" = 'gamma' WHERE "id" = first_id;
    BEGIN
        UPDATE "WorkOrderTemplate" SET "draftNameKey" = 'alpha' WHERE "id" = second_id;
        RAISE EXCEPTION 'Published name accepted for another draft';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    UPDATE "WorkOrderTemplate" SET "publishedNameKey" = 'gamma', "draftNameKey" = NULL,
        "draftName" = NULL, "draftDefinition" = NULL WHERE "id" = first_id;
    UPDATE "WorkOrderTemplate" SET "draftNameKey" = 'alpha' WHERE "id" = second_id;
    DELETE FROM "WorkOrderTemplate" WHERE "id" = second_id;
    IF EXISTS (SELECT FROM template_name_reservation WHERE template_id = second_id)
        OR NOT EXISTS (SELECT FROM template_name_reservation
                       WHERE template_id = first_id AND name_key = 'gamma')
    THEN RAISE EXCEPTION 'Incorrect reservation after publication or discard'; END IF;

    INSERT INTO "WorkOrderTemplateVersion" ("id", "templateId", "version", "name", "definition", "publishedBy")
    VALUES (version_id, first_id, 1, 'Gamma', '{}', actor);
    BEGIN
        UPDATE "WorkOrderTemplateVersion" SET "name" = 'Changed' WHERE "id" = version_id;
        RAISE EXCEPTION 'Published version update accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        DELETE FROM "WorkOrderTemplateVersion" WHERE "id" = version_id;
        RAISE EXCEPTION 'Published version deletion accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END;
$$;

ROLLBACK;
