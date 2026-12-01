-- Note<->Task diventa N:N: prima si crea NoteTask e si backfilla da Note.taskId
-- (incluse le note nel cestino, cosi' un ripristino non perde il collegamento),
-- solo dopo si droppa la vecchia colonna scalare.

-- CreateTable
CREATE TABLE "NoteTask" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NoteTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NoteTask_noteId_taskId_key" ON "NoteTask"("noteId", "taskId");

-- CreateIndex
CREATE INDEX "NoteTask_taskId_idx" ON "NoteTask"("taskId");

-- AddForeignKey
ALTER TABLE "NoteTask" ADD CONSTRAINT "NoteTask_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill dai collegamenti Note.taskId esistenti (nessun filtro su deletedAt).
INSERT INTO "NoteTask" ("id", "noteId", "taskId", "createdAt")
SELECT gen_random_uuid()::text, "id", "taskId", now()
FROM "Note"
WHERE "taskId" IS NOT NULL;

-- DropIndex
DROP INDEX "Note_taskId_idx";

-- AlterTable
ALTER TABLE "Note" DROP COLUMN "taskId";
