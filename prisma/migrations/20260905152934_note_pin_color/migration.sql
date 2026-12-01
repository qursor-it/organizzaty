-- AlterTable
ALTER TABLE "Note" ADD COLUMN     "color" TEXT,
ADD COLUMN     "pinned" BOOLEAN NOT NULL DEFAULT false;
