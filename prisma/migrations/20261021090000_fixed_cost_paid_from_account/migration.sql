-- Spese ricorrenti (BOARD-51): conto da cui si pagano le spese generate automaticamente.
-- AlterTable
ALTER TABLE "FixedCost" ADD COLUMN "paidFromAccountId" TEXT;
