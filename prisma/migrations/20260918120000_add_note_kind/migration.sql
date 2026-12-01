-- CreateEnum
CREATE TYPE "NoteKind" AS ENUM ('NOTE', 'KNOWLEDGE');

-- AlterTable
ALTER TABLE "Note" ADD COLUMN     "kind" "NoteKind" NOT NULL DEFAULT 'NOTE';

-- CreateIndex
CREATE INDEX "Note_kind_idx" ON "Note"("kind");
