-- CreateEnum
CREATE TYPE "Theme" AS ENUM ('light', 'dark', 'system');

-- CreateTable
CREATE TABLE "AppSettings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "brandName" TEXT NOT NULL DEFAULT 'qursor',
    "brandLogoUrl" TEXT,
    "brandWebsite" TEXT,
    "brandEmail" TEXT,
    "brandPhone" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Europe/Rome',
    "defaultCurrency" TEXT NOT NULL DEFAULT 'EUR',
    "locale" TEXT NOT NULL DEFAULT 'it-IT',
    "dateFormat" TEXT NOT NULL DEFAULT 'DD/MM/YYYY',
    "quoteNumberPrefix" TEXT NOT NULL DEFAULT 'PRV',
    "quoteNumberIncludeYear" BOOLEAN NOT NULL DEFAULT true,
    "quoteNumberNextSequence" INTEGER NOT NULL DEFAULT 1,
    "quoteDefaultTaxRate" DECIMAL(5,2) NOT NULL DEFAULT 22,
    "quoteDefaultValidityDays" INTEGER NOT NULL DEFAULT 30,
    "quoteDefaultTerms" TEXT,
    "quoteDefaultFooterNote" TEXT,
    "quotePdfTemplate" TEXT NOT NULL DEFAULT 'default',
    "marcaDaBolloAmount" DECIMAL(6,2) NOT NULL DEFAULT 2.00,
    "marcaDaBolloThreshold" DECIMAL(8,2) NOT NULL DEFAULT 77.47,
    "invoiceDefaultPrefix" TEXT NOT NULL DEFAULT 'FT',
    "invoiceDefaultPaymentDueDays" INTEGER NOT NULL DEFAULT 30,
    "invoiceDefaultNotes" TEXT,
    "appDisplayName" TEXT NOT NULL DEFAULT 'HUB',
    "defaultTheme" "Theme" NOT NULL DEFAULT 'system',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "AppSettings_pkey" PRIMARY KEY ("id")
);
