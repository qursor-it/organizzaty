-- Backfill: i lead esistenti senza companyName usano il proprio nome come
-- ragione sociale, per poter rendere la colonna NOT NULL senza perdere righe.
UPDATE "Lead" SET "companyName" = "name" WHERE "companyName" IS NULL;

-- AlterTable
ALTER TABLE "Lead" ALTER COLUMN "companyName" SET NOT NULL;

-- AlterTable
ALTER TABLE "ClientContact" DROP CONSTRAINT "ClientContact_clientId_fkey";
ALTER TABLE "ClientContact" ALTER COLUMN "clientId" DROP NOT NULL;
ALTER TABLE "ClientContact" ADD COLUMN "leadId" TEXT;
ALTER TABLE "ClientContact" ADD CONSTRAINT "ClientContact_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "ClientContact_leadId_idx" ON "ClientContact"("leadId");
