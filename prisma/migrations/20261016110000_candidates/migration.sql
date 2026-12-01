-- Colloqui (BOARD-45): candidati, i loro colloqui e le valutazioni di chi li conduce.
-- Tolti a mano i DROP degli indici trigram, di Communication.searchVector e di RateLimitBucket (vedi docs/DATABASE.md).
-- CreateEnum
CREATE TYPE "CandidateStatus" AS ENUM ('new', 'in_progress', 'hired', 'rejected', 'withdrawn');

-- CreateEnum
CREATE TYPE "InterviewStatus" AS ENUM ('scheduled', 'done', 'cancelled');

-- CreateTable
CREATE TABLE "Candidate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "firstName" TEXT NOT NULL,
    "lastName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "position" TEXT,
    "source" TEXT,
    "profileUrl" TEXT,
    "status" "CandidateStatus" NOT NULL DEFAULT 'new',
    "notes" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Candidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Interview" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "candidateId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "durationMinutes" INTEGER,
    "location" TEXT,
    "status" "InterviewStatus" NOT NULL DEFAULT 'scheduled',
    "interviewerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notes" TEXT,
    "calendarEventId" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Interview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterviewRating" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL DEFAULT hub_current_organization_id(),
    "interviewId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InterviewRating_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Candidate_status_idx" ON "Candidate"("status");

-- CreateIndex
CREATE INDEX "Candidate_deletedAt_idx" ON "Candidate"("deletedAt");

-- CreateIndex
CREATE INDEX "Candidate_createdAt_idx" ON "Candidate"("createdAt");

-- CreateIndex
CREATE INDEX "Candidate_organizationId_idx" ON "Candidate"("organizationId");

-- CreateIndex
CREATE INDEX "Interview_candidateId_idx" ON "Interview"("candidateId");

-- CreateIndex
CREATE INDEX "Interview_scheduledAt_idx" ON "Interview"("scheduledAt");

-- CreateIndex
CREATE INDEX "Interview_organizationId_idx" ON "Interview"("organizationId");

-- CreateIndex
CREATE INDEX "InterviewRating_organizationId_idx" ON "InterviewRating"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "InterviewRating_interviewId_userId_key" ON "InterviewRating"("interviewId", "userId");

-- AddForeignKey
ALTER TABLE "Candidate" ADD CONSTRAINT "Candidate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewRating" ADD CONSTRAINT "InterviewRating_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewRating" ADD CONSTRAINT "InterviewRating_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security: stessa policy delle altre tabelle d'azienda, generata da
-- scripts/db/generate-rls-migration.ts (pnpm db:rls-migration).

ALTER TABLE "Candidate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Candidate" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Candidate"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "Interview" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Interview" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "Interview"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));

ALTER TABLE "InterviewRating" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InterviewRating" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "InterviewRating"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
