-- Attività: ricorrenze e promemoria (notifica in-app dal cron).
ALTER TABLE "Activity" ADD COLUMN "recurrence" TEXT,
ADD COLUMN "reminderAt" TIMESTAMP(3),
ADD COLUMN "reminderSentAt" TIMESTAMP(3);

CREATE INDEX "Activity_reminderSentAt_reminderAt_idx" ON "Activity"("reminderSentAt", "reminderAt");

ALTER TYPE "NotificationType" ADD VALUE 'activity_reminder';
