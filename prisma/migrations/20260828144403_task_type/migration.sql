-- CreateEnum
CREATE TYPE "TaskType" AS ENUM ('bug', 'feature');

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "type" "TaskType";
