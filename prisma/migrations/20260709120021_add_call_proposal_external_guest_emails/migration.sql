-- AlterTable
ALTER TABLE "CallProposal" ADD COLUMN     "externalGuestEmails" TEXT[] DEFAULT ARRAY[]::TEXT[];
