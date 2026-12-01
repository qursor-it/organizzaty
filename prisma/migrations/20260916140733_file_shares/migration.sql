-- CreateEnum
CREATE TYPE "FileShareType" AS ENUM ('download', 'upload');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'file_share_submission_received';

-- CreateTable
CREATE TABLE "FileShare" (
    "id" TEXT NOT NULL,
    "type" "FileShareType" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "publicToken" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "passwordUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clientId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FileShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileShareSubmission" (
    "id" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "uploaderName" TEXT NOT NULL,
    "message" TEXT,
    "attachmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "clientId" TEXT,
    "completedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FileShareSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FileShare_publicToken_key" ON "FileShare"("publicToken");

-- CreateIndex
CREATE INDEX "FileShare_type_deletedAt_idx" ON "FileShare"("type", "deletedAt");

-- CreateIndex
CREATE INDEX "FileShare_clientId_idx" ON "FileShare"("clientId");

-- CreateIndex
CREATE INDEX "FileShare_deletedAt_idx" ON "FileShare"("deletedAt");

-- CreateIndex
CREATE INDEX "FileShareSubmission_shareId_idx" ON "FileShareSubmission"("shareId");

-- CreateIndex
CREATE INDEX "FileShareSubmission_completedAt_reviewedAt_idx" ON "FileShareSubmission"("completedAt", "reviewedAt");

-- CreateIndex
CREATE INDEX "FileShareSubmission_clientId_idx" ON "FileShareSubmission"("clientId");

-- CreateIndex
CREATE INDEX "FileShareSubmission_deletedAt_idx" ON "FileShareSubmission"("deletedAt");

-- AddForeignKey
ALTER TABLE "FileShareSubmission" ADD CONSTRAINT "FileShareSubmission_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "FileShare"("id") ON DELETE CASCADE ON UPDATE CASCADE;
