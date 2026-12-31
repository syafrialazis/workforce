ALTER TABLE "User" ADD COLUMN "activationTokenHash" TEXT;
ALTER TABLE "User" ADD COLUMN "activationExpiresAt" DATETIME;
CREATE UNIQUE INDEX "User_activationTokenHash_key" ON "User"("activationTokenHash");
