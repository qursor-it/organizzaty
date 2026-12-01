-- CreateEnum
CREATE TYPE "MoneyAccountType" AS ENUM ('company_account', 'cash', 'founder_wallet', 'receivable', 'payable', 'tax_reserve', 'project_budget', 'other');

-- CreateTable
CREATE TABLE "MoneyAccount" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "MoneyAccountType" NOT NULL DEFAULT 'other',
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "initialBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MoneyAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MoneyMovement" (
    "id" TEXT NOT NULL,
    "fromAccountId" TEXT,
    "toAccountId" TEXT,
    "clientId" TEXT,
    "projectId" TEXT,
    "invoiceId" TEXT,
    "paymentId" TEXT,
    "expenseId" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "movementDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MoneyMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MoneyAccount_isActive_idx" ON "MoneyAccount"("isActive");

-- CreateIndex
CREATE INDEX "MoneyAccount_deletedAt_idx" ON "MoneyAccount"("deletedAt");

-- CreateIndex
CREATE INDEX "MoneyMovement_fromAccountId_idx" ON "MoneyMovement"("fromAccountId");

-- CreateIndex
CREATE INDEX "MoneyMovement_toAccountId_idx" ON "MoneyMovement"("toAccountId");

-- CreateIndex
CREATE INDEX "MoneyMovement_clientId_idx" ON "MoneyMovement"("clientId");

-- CreateIndex
CREATE INDEX "MoneyMovement_expenseId_idx" ON "MoneyMovement"("expenseId");

-- CreateIndex
CREATE INDEX "MoneyMovement_paymentId_idx" ON "MoneyMovement"("paymentId");

-- CreateIndex
CREATE INDEX "MoneyMovement_deletedAt_idx" ON "MoneyMovement"("deletedAt");
