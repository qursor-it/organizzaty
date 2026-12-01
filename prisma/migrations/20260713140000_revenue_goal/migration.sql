-- AlterTable
ALTER TABLE "AppSettings"
  ADD COLUMN "revenueGoalEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "revenueGoalAmount" DECIMAL(12,2),
  ADD COLUMN "revenueGoalDeadline" TIMESTAMP(3);
