CREATE TABLE "WorkOrderTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "revision" INTEGER NOT NULL DEFAULT 0 CHECK ("revision" >= 0),
    "isActive" BOOLEAN NOT NULL DEFAULT true CHECK ("isActive" IN (0,1)),
    "publishedNameKey" TEXT,
    "draftNameKey" TEXT,
    "draftName" TEXT,
    "draftDescription" TEXT,
    "draftDefinition" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    CHECK ("publishedNameKey" IS NOT NULL OR "draftNameKey" IS NOT NULL),
    CHECK (("draftNameKey" IS NULL) = ("draftName" IS NULL) AND ("draftName" IS NULL) = ("draftDefinition" IS NULL)),
    CONSTRAINT "WorkOrderTemplate_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkOrderTemplate_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "WorkOrderTemplateVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL CHECK ("version" > 0),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "definition" JSONB NOT NULL,
    "publishedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedBy" TEXT NOT NULL,
    CONSTRAINT "WorkOrderTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "WorkOrderTemplate" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderTemplateVersion_publishedBy_fkey" FOREIGN KEY ("publishedBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "WorkOrderTemplate_publishedNameKey_key" ON "WorkOrderTemplate"("publishedNameKey");

CREATE UNIQUE INDEX "WorkOrderTemplate_draftNameKey_key" ON "WorkOrderTemplate"("draftNameKey");

CREATE UNIQUE INDEX "WorkOrderTemplateVersion_templateId_version_key" ON "WorkOrderTemplateVersion"("templateId", "version");


-- A rename reserves both names until publication or discard.
CREATE TRIGGER template_name_insert
BEFORE INSERT ON WorkOrderTemplate
WHEN EXISTS (
    SELECT 1 FROM WorkOrderTemplate
    WHERE id <> NEW.id AND (draftNameKey = NEW.publishedNameKey OR publishedNameKey = NEW.draftNameKey)
)
BEGIN
    SELECT RAISE(ABORT, 'Template name reserved');
END;

CREATE TRIGGER template_name_update
BEFORE UPDATE OF draftNameKey, publishedNameKey ON WorkOrderTemplate
WHEN EXISTS (
    SELECT 1 FROM WorkOrderTemplate
    WHERE id <> NEW.id AND (draftNameKey = NEW.publishedNameKey OR publishedNameKey = NEW.draftNameKey)
)
BEGIN
    SELECT RAISE(ABORT, 'Template name reserved');
END;

-- SQLite REPLACE can bypass delete triggers. Guard conflicting inserts directly.
CREATE TRIGGER template_version_insert
BEFORE INSERT ON WorkOrderTemplateVersion
WHEN EXISTS (
    SELECT 1 FROM WorkOrderTemplateVersion
    WHERE id = NEW.id OR (templateId = NEW.templateId AND version = NEW.version)
)
BEGIN
    SELECT RAISE(ABORT, 'Published version already exists');
END;

CREATE TRIGGER template_version_update
BEFORE UPDATE ON WorkOrderTemplateVersion
BEGIN
    SELECT RAISE(ABORT, 'Published versions are immutable');
END;

CREATE TRIGGER template_version_delete
BEFORE DELETE ON WorkOrderTemplateVersion
BEGIN
    SELECT RAISE(ABORT, 'Published versions are immutable');
END;
