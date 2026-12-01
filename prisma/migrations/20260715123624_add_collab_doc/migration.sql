-- CreateTable
CREATE TABLE "CollabDoc" (
    "name" TEXT NOT NULL,
    "state" BYTEA NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "CollabDoc_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "CollabDoc_updatedAt_idx" ON "CollabDoc"("updatedAt");
