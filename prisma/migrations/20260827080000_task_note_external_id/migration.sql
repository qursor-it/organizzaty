-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Note" ADD COLUMN     "externalId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Task_externalId_key" ON "Task"("externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Note_externalId_key" ON "Note"("externalId");
