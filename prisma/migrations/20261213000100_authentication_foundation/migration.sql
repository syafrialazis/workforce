-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL CHECK ("email" = lower(trim("email")) AND length("email") BETWEEN 3 AND 254),
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'WORKER' CHECK ("role" IN ('ADMIN','REVIEWER','WORKER')),
    "isActive" BOOLEAN NOT NULL DEFAULT true CHECK ("isActive" IN (0,1)),
    "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "updatedAt" DATETIME NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "User_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "User_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LoginThrottle" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "attempts" INTEGER NOT NULL,
    "windowStartedAt" BIGINT NOT NULL,
    "blockedUntil" BIGINT,
    "updatedAt" BIGINT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "LoginThrottle_updatedAt_idx" ON "LoginThrottle"("updatedAt");

-- Invalidate existing sessions even for privileged changes made outside Prisma.
CREATE TRIGGER "User_revoke_sessions"
AFTER UPDATE OF "role", "passwordHash", "isActive" ON "User"
WHEN NEW."sessionVersion" = OLD."sessionVersion" AND
  (NEW."role" <> OLD."role" OR NEW."passwordHash" <> OLD."passwordHash" OR NEW."isActive" <> OLD."isActive")
BEGIN
  UPDATE "User" SET "sessionVersion" = OLD."sessionVersion" + 1 WHERE "id" = NEW."id";
END;
