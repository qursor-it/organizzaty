-- AlterTable
ALTER TABLE "CalendarEvent" ADD COLUMN     "externalGuestEmails" TEXT[] DEFAULT ARRAY[]::TEXT[];
