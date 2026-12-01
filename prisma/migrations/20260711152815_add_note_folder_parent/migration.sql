-- AlterTable
ALTER TABLE "NoteFolder" ADD COLUMN     "parentId" TEXT;

-- CreateIndex
CREATE INDEX "NoteFolder_parentId_idx" ON "NoteFolder"("parentId");
