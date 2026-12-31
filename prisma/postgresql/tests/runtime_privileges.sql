-- Run as workforce_app in an isolated PostgreSQL 17 verification database.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO "workforce";

DO $$
DECLARE
    mismatch text;
BEGIN
    IF current_user <> 'workforce_app' OR current_schema() <> 'workforce'
       OR NOT has_schema_privilege('workforce', 'USAGE')
       OR has_schema_privilege('workforce', 'CREATE')
       OR has_schema_privilege('public', 'CREATE')
       OR has_database_privilege(current_database(), 'CREATE')
       OR pg_has_role('workforce_migration', 'MEMBER')
       OR EXISTS (SELECT FROM pg_roles WHERE rolname = current_user
           AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)) THEN
        RAISE EXCEPTION 'Unexpected runtime role or schema privileges';
    END IF;

    -- Check effective rights, including inherited and PUBLIC permissions.
    WITH expected(name, rights) AS (VALUES
        ('User', 'SIU'), ('LoginThrottle', 'SIUD'), ('WorkOrderTemplate', 'SIUD'),
        ('WorkOrderTemplateVersion', 'SI'), ('WorkOrder', 'SIUD'), ('WorkOrderSequence', 'SIU'),
        ('WorkOrderHistory', 'SI'), ('WorkOrderEvidence', 'SID'), ('WorkOrderCurrentEvidence', 'SD'),
        ('WorkOrderSubmission', 'S'), ('WorkOrderSubmissionEvidence', 'S'), ('WorkOrderReview', 'SIU'),
        ('WorkOrderAssignment', 'S'), ('WorkOrderAssignmentRequest', 'SIU'),
        ('template_name_reservation', ''), ('_prisma_migrations', '')
    ), actual AS (
        SELECT relname, relowner, oid FROM pg_class
        WHERE relnamespace = 'workforce'::regnamespace AND relkind IN ('r','p')
    )
    SELECT string_agg(coalesce(name, relname), ', ') INTO mismatch
    FROM expected FULL JOIN actual ON name = relname
    WHERE name IS NULL OR relname IS NULL OR relowner <> 'workforce_migration'::regrole
       OR has_table_privilege(oid, 'SELECT') <> (rights LIKE '%S%')
       OR has_table_privilege(oid, 'INSERT') <> (rights LIKE '%I%')
       OR has_table_privilege(oid, 'UPDATE') <> (rights LIKE '%U%')
       OR has_table_privilege(oid, 'DELETE') <> (rights LIKE '%D%')
       OR has_table_privilege(oid, 'TRUNCATE, REFERENCES, TRIGGER, MAINTAIN');
    IF mismatch IS NOT NULL THEN RAISE EXCEPTION 'Unexpected table rights on %', mismatch; END IF;

    IF NOT has_function_privilege('workforce.responses_fit(jsonb)', 'EXECUTE')
       OR EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'workforce'::regnamespace
           AND prorettype = 'trigger'::regtype AND has_function_privilege(oid, 'EXECUTE')) THEN
        RAISE EXCEPTION 'Unexpected function privileges';
    END IF;

    INSERT INTO workforce."WorkOrderSequence" VALUES ('202612', 1);
    UPDATE workforce."WorkOrderSequence" SET "lastNumber" = "lastNumber" + 1
    WHERE "monthKey" = '202612';
    IF (SELECT "lastNumber" FROM workforce."WorkOrderSequence" WHERE "monthKey" = '202612')
        IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'Runtime sequence advancement failed';
    END IF;

    BEGIN
        PERFORM 1 FROM workforce._prisma_migrations;
        RAISE EXCEPTION 'Runtime can read migration history';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        UPDATE workforce."WorkOrderSubmission" SET responses = '{}' WHERE false;
        RAISE EXCEPTION 'Runtime can edit snapshots';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        CREATE TABLE workforce.permission_probe (id integer);
        RAISE EXCEPTION 'Runtime can create objects';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

ROLLBACK;
