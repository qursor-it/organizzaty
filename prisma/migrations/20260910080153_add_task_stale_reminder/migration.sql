-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'task_stale';

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "discordNotifyTaskStale" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "taskStaleReminderDays" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "staleReminderSentAt" TIMESTAMP(3),
ADD COLUMN     "staleReminderStep" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "Task_staleReminderStep_staleReminderSentAt_idx" ON "Task"("staleReminderStep", "staleReminderSentAt");
