-- CreateEnum
CREATE TYPE "DashboardView" AS ENUM ('data', 'tasks');

-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "defaultDashboard" "DashboardView" NOT NULL DEFAULT 'data';
