-- AlterTable
ALTER TABLE "MoneyMovement" ADD COLUMN     "personalInvoiceId" TEXT;

-- AlterTable
ALTER TABLE "PersonalInvoice" ADD COLUMN     "taxPercent" DECIMAL(5,2),
ADD COLUMN     "toAccountId" TEXT;

-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "companyMainAccountId" TEXT,
ADD COLUMN     "companyTaxAccountId" TEXT;

-- CreateIndex
CREATE INDEX "MoneyMovement_personalInvoiceId_idx" ON "MoneyMovement"("personalInvoiceId");
