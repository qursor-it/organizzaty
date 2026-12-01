-- AlterTable
ALTER TABLE "Note" ADD COLUMN     "folderId" TEXT,
ADD COLUMN     "sortOrder" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "NoteFolder" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "NoteFolder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NoteFolder_createdById_idx" ON "NoteFolder"("createdById");

-- CreateIndex
CREATE INDEX "NoteFolder_deletedAt_idx" ON "NoteFolder"("deletedAt");

-- CreateIndex
CREATE INDEX "Note_folderId_idx" ON "Note"("folderId");
