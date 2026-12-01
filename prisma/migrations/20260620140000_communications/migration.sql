-- CreateEnum
CREATE TYPE "CommunicationKind" AS ENUM ('email', 'call', 'meeting');

-- CreateEnum
CREATE TYPE "CommunicationDirection" AS ENUM ('inbound', 'outbound', 'internal');

-- CreateTable
CREATE TABLE "Communication" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "contactId" TEXT,
    "kind" "CommunicationKind" NOT NULL,
    "direction" "CommunicationDirection" NOT NULL DEFAULT 'internal',
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "fromAddress" TEXT,
    "toAddresses" TEXT,
    "durationMinutes" INTEGER,
    "externalId" TEXT,
    "metadata" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Communication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Communication_externalId_key" ON "Communication"("externalId");

-- CreateIndex
CREATE INDEX "Communication_clientId_occurredAt_idx" ON "Communication"("clientId", "occurredAt");

-- Full-text search (italiano): colonna generata su subject+body + indice GIN.
-- Gestita via SQL (non nello schema Prisma); le query usano $queryRaw.
ALTER TABLE "Communication"
  ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('italian', coalesce("subject", '') || ' ' || coalesce("body", ''))
  ) STORED;

CREATE INDEX "Communication_searchVector_idx"
  ON "Communication" USING GIN ("searchVector");
