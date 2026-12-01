-- CreateEnum
CREATE TYPE "PersonalInvoiceStatus" AS ENUM ('issued', 'paid', 'cancelled');

-- AlterTable: percentuali di accantonamento tasse della finanza personale
ALTER TABLE "UserProfile" ADD COLUMN "personalTaxRate" DECIMAL(5,2);
ALTER TABLE "UserProfile" ADD COLUMN "companyTaxRate" DECIMAL(5,2);

-- CreateTable
CREATE TABLE "PersonalClient" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vatOrTaxCode" TEXT,
    "email" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "PersonalClient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonalInvoice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "personalClientId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "issueDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "status" "PersonalInvoiceStatus" NOT NULL DEFAULT 'issued',
    "paidAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "PersonalInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonalTaxPayment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "paidAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "PersonalTaxPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PersonalClient_userId_deletedAt_idx" ON "PersonalClient"("userId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PersonalInvoice_userId_number_key" ON "PersonalInvoice"("userId", "number");

-- CreateIndex
CREATE INDEX "PersonalInvoice_userId_deletedAt_idx" ON "PersonalInvoice"("userId", "deletedAt");

-- CreateIndex
CREATE INDEX "PersonalInvoice_userId_issueDate_idx" ON "PersonalInvoice"("userId", "issueDate");

-- CreateIndex
CREATE INDEX "PersonalInvoice_userId_paidAt_idx" ON "PersonalInvoice"("userId", "paidAt");

-- CreateIndex
CREATE INDEX "PersonalTaxPayment_userId_paidAt_idx" ON "PersonalTaxPayment"("userId", "paidAt");

-- CreateIndex
CREATE INDEX "PersonalTaxPayment_userId_deletedAt_idx" ON "PersonalTaxPayment"("userId", "deletedAt");
