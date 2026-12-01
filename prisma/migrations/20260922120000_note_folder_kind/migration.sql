-- AlterTable
ALTER TABLE "NoteFolder" ADD COLUMN     "kind" "NoteKind" NOT NULL DEFAULT 'NOTE';

-- CreateIndex
CREATE INDEX "NoteFolder_kind_idx" ON "NoteFolder"("kind");
