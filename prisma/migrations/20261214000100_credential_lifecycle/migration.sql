ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false CHECK ("mustChangePassword" IN (0, 1));
ALTER TABLE "User" ADD COLUMN "temporaryPasswordExpiresAt" DATETIME;
ALTER TABLE "User" ADD COLUMN "passwordChangedAt" DATETIME;
