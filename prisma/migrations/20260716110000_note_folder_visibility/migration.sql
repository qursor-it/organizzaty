-- AlterTable: visibilità per-nota. Nuove note private (default false); le
-- note pre-esistenti diventano pubbliche per non cambiare comportamento.
ALTER TABLE "Note" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Note" ADD COLUMN "allowedViewerIds" TEXT[] NOT NULL DEFAULT '{}';
UPDATE "Note" SET "isPublic" = true;

-- AlterTable: stessa visibilità per le cartelle note. Nuove cartelle private;
-- le cartelle pre-esistenti diventano pubbliche.
ALTER TABLE "NoteFolder" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "NoteFolder" ADD COLUMN "allowedViewerIds" TEXT[] NOT NULL DEFAULT '{}';
UPDATE "NoteFolder" SET "isPublic" = true;
