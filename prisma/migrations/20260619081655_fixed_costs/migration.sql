-- CreateEnum
CREATE TYPE "FixedCostFrequency" AS ENUM ('monthly', 'quarterly', 'semiannual', 'annual');

-- CreateTable
CREATE TABLE "FixedCost" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "frequency" "FixedCostFrequency" NOT NULL,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "categoryId" TEXT,
    "supplierName" TEXT,
    "projectId" TEXT,
    "clientId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FixedCost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FixedCost_isActive_idx" ON "FixedCost"("isActive");

-- CreateIndex
CREATE INDEX "FixedCost_categoryId_idx" ON "FixedCost"("categoryId");

-- CreateIndex
CREATE INDEX "FixedCost_deletedAt_idx" ON "FixedCost"("deletedAt");
