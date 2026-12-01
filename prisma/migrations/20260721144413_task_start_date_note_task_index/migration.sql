/*
  Warnings:

  - You are about to drop the column `searchVector` on the `Communication` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "Communication_searchVector_idx";

-- AlterTable
ALTER TABLE "Communication" DROP COLUMN "searchVector";

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "startDate" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Note_taskId_idx" ON "Note"("taskId");

-- CreateIndex
CREATE INDEX "Task_startDate_idx" ON "Task"("startDate");
