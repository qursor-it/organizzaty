-- AlterEnum
ALTER TYPE "StorageBackend" ADD VALUE 'hetzner';

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN "hetznerBucketName" TEXT,
ADD COLUMN "hetznerPublicBaseUrl" TEXT,
ADD COLUMN "hetznerRegion" TEXT;
