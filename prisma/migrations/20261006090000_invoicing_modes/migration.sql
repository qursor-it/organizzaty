-- A3: fatturazione a due modalità. Piano: docs/superpowers/plans/2026-10-04-multi-azienda-a3.md
--
-- 1. la modalità, l'identità fiscale e il contatore dell'azienda (OrganizationSettings);
-- 2. l'ambito di numerazione di ogni fattura e il nuovo vincolo di unicità.
--
-- Nessun numero esistente cambia: ogni fattura riceve come ambito il suo emittente,
-- quindi la nuova unicità (organizationId, numberingScope, number) coincide con
-- la vecchia (organizationId, issuedByUserId, number). Ogni azienda esistente
-- resta in modalità professionista, con i contatori delle membership intatti.

CREATE TYPE "InvoicingMode" AS ENUM ('professionista', 'azienda');

ALTER TABLE "OrganizationSettings"
  ADD COLUMN "invoicingMode" "InvoicingMode" NOT NULL DEFAULT 'professionista',
  ADD COLUMN "invoiceCurrentYear" INTEGER,
  ADD COLUMN "invoiceNextSequence" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "companyLegalName" TEXT,
  ADD COLUMN "companyVatNumber" TEXT,
  ADD COLUMN "companyTaxCode" TEXT,
  ADD COLUMN "companyTaxRegime" "TaxRegime" NOT NULL DEFAULT 'ordinario',
  ADD COLUMN "companyContributoPrevidenzialeRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN "companySdi" TEXT,
  ADD COLUMN "companyPec" TEXT,
  ADD COLUMN "companyAddressLine1" TEXT,
  ADD COLUMN "companyAddressLine2" TEXT,
  ADD COLUMN "companyCity" TEXT,
  ADD COLUMN "companyPostalCode" TEXT,
  ADD COLUMN "companyProvince" TEXT,
  ADD COLUMN "companyCountry" TEXT DEFAULT 'IT',
  ADD COLUMN "companyIban" TEXT,
  ADD COLUMN "companyBankName" TEXT,
  ADD COLUMN "companyDefaultMoneyAccountId" TEXT;

ALTER TABLE "Invoice" ADD COLUMN "numberingScope" TEXT;
UPDATE "Invoice" SET "numberingScope" = "issuedByUserId";
ALTER TABLE "Invoice" ALTER COLUMN "numberingScope" SET NOT NULL;

DROP INDEX "Invoice_organizationId_issuedByUserId_number_key";
CREATE UNIQUE INDEX "Invoice_organizationId_numberingScope_number_key"
  ON "Invoice"("organizationId", "numberingScope", "number");
