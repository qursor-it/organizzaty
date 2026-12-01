/*
  Warnings:

  - You are about to drop the column `searchVector` on the `Communication` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "Communication_searchVector_idx";

-- AlterTable
ALTER TABLE "Communication" DROP COLUMN "searchVector";

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "managerId" TEXT;

-- CreateIndex
CREATE INDEX "Project_managerId_idx" ON "Project"("managerId");
