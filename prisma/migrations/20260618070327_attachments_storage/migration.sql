-- CreateEnum
CREATE TYPE "StorageBackend" AS ENUM ('local', 'r2');

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "r2BucketName" TEXT,
ADD COLUMN     "r2PublicBaseUrl" TEXT,
ADD COLUMN     "storageBackend" "StorageBackend" NOT NULL DEFAULT 'local';

-- CreateTable
CREATE TABLE "Attachment" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storageBackend" "StorageBackend" NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Attachment_entityType_entityId_idx" ON "Attachment"("entityType", "entityId");
