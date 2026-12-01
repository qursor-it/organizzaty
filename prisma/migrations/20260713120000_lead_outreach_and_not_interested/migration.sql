-- AlterEnum
ALTER TYPE "LeadStatus" ADD VALUE 'not_interested';

-- AlterTable
ALTER TABLE "Communication" ALTER COLUMN "clientId" DROP NOT NULL;
ALTER TABLE "Communication" ADD COLUMN "leadId" TEXT;

-- CreateIndex
CREATE INDEX "Communication_leadId_occurredAt_idx" ON "Communication"("leadId", "occurredAt");
