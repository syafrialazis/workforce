BEGIN;
SET LOCAL search_path TO "workforce";

ALTER TABLE "User" ADD CONSTRAINT "User_email_normalized"
    CHECK (length("email") BETWEEN 3 AND 254 AND "email" = lower(btrim("email") COLLATE "C"));

-- Explicit revocation by the caller must not increment the version twice.
CREATE FUNCTION workforce.revoke_user_sessions() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW."sessionVersion" := OLD."sessionVersion" + 1;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "User_revoke_sessions"
BEFORE UPDATE OF "role", "passwordHash", "isActive" ON "User"
FOR EACH ROW
WHEN (NEW."sessionVersion" = OLD."sessionVersion" AND
    (NEW."role" <> OLD."role" OR NEW."passwordHash" <> OLD."passwordHash"
     OR NEW."isActive" <> OLD."isActive"))
EXECUTE FUNCTION workforce.revoke_user_sessions();

ALTER TABLE "WorkOrderTemplate"
    ADD CONSTRAINT template_revision CHECK ("revision" >= 0),
    ADD CONSTRAINT template_has_name CHECK ("publishedNameKey" IS NOT NULL OR "draftNameKey" IS NOT NULL),
    ADD CONSTRAINT template_draft_complete CHECK (
        ("draftNameKey" IS NULL) = ("draftName" IS NULL) AND
        ("draftName" IS NULL) = ("draftDefinition" IS NULL)
    );

ALTER TABLE "WorkOrderTemplateVersion"
    ADD CONSTRAINT template_version_positive CHECK ("version" > 0);

CREATE FUNCTION workforce.reject_version_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Published versions are immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER template_version_immutable
BEFORE UPDATE OR DELETE ON "WorkOrderTemplateVersion"
FOR EACH ROW EXECUTE FUNCTION workforce.reject_version_change();

-- A single unique index arbitrates concurrent reservations across both name columns.
CREATE TABLE workforce.template_name_reservation (
    name_key TEXT PRIMARY KEY,
    template_id TEXT NOT NULL REFERENCES workforce."WorkOrderTemplate"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX template_name_owner ON workforce.template_name_reservation (template_id);
REVOKE ALL ON workforce.template_name_reservation FROM PUBLIC, workforce_app;

-- UNION collapses identical draft and published names on the same template.
INSERT INTO workforce.template_name_reservation (name_key, template_id)
SELECT "publishedNameKey", "id" FROM "WorkOrderTemplate" WHERE "publishedNameKey" IS NOT NULL
UNION
SELECT "draftNameKey", "id" FROM "WorkOrderTemplate" WHERE "draftNameKey" IS NOT NULL;

-- Only this trigger needs the owner's rights to maintain the private table.
CREATE FUNCTION workforce.reserve_template_names() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        DELETE FROM workforce.template_name_reservation WHERE template_id = NEW."id";
    END IF;
    INSERT INTO workforce.template_name_reservation (name_key, template_id)
    SELECT NEW."publishedNameKey", NEW."id" WHERE NEW."publishedNameKey" IS NOT NULL
    UNION
    SELECT NEW."draftNameKey", NEW."id" WHERE NEW."draftNameKey" IS NOT NULL;
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION workforce.reserve_template_names() FROM PUBLIC;
CREATE TRIGGER template_names
AFTER INSERT OR UPDATE OF "publishedNameKey", "draftNameKey" ON "WorkOrderTemplate"
FOR EACH ROW EXECUTE FUNCTION workforce.reserve_template_names();

COMMIT;
