-- CreateEnum
CREATE TYPE "NoteType" AS ENUM ('TEXT', 'CANVAS');

-- AlterTable
ALTER TABLE "Note" ADD COLUMN "type" "NoteType" NOT NULL DEFAULT 'TEXT';
