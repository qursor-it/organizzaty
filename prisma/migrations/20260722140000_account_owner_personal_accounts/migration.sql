-- AlterTable: proprietario del conto (null = conto aziendale)
ALTER TABLE "MoneyAccount" ADD COLUMN "ownerUserId" TEXT;

-- CreateIndex
CREATE INDEX "MoneyAccount_ownerUserId_idx" ON "MoneyAccount"("ownerUserId");

-- AlterTable: conti scelti nella finanza personale
ALTER TABLE "UserProfile" ADD COLUMN "personalMainAccountId" TEXT;
ALTER TABLE "UserProfile" ADD COLUMN "personalTaxAccountId" TEXT;
