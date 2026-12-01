-- CreateEnum
CREATE TYPE "ServiceUnit" AS ENUM ('ora', 'giorno', 'forfait', 'altro');

-- CreateTable
CREATE TABLE "ServiceItem" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "defaultUnitPrice" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "defaultTaxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "unit" "ServiceUnit" NOT NULL DEFAULT 'altro',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ServiceItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ServiceItem_isActive_idx" ON "ServiceItem"("isActive");

-- CreateIndex
CREATE INDEX "ServiceItem_deletedAt_idx" ON "ServiceItem"("deletedAt");
