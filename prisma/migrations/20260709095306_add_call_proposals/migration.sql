-- CreateEnum
CREATE TYPE "CallProposalStatus" AS ENUM ('pending', 'confirmed', 'cancelled');

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "discordNotifyCallProposalConfirmed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "discordNotifyCallProposalCreated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "discordNotifyCallProposalDeclined" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CallProposal" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "clientId" TEXT,
    "status" "CallProposalStatus" NOT NULL DEFAULT 'pending',
    "invitedUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "publicToken" TEXT,
    "externalSelectedSlotIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "externalDeclinedAt" TIMESTAMP(3),
    "confirmedSlotId" TEXT,
    "confirmedEventId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "CallProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallProposalSlot" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallProposalSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallProposalVote" (
    "id" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallProposalVote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CallProposal_publicToken_key" ON "CallProposal"("publicToken");

-- CreateIndex
CREATE INDEX "CallProposal_clientId_idx" ON "CallProposal"("clientId");

-- CreateIndex
CREATE INDEX "CallProposal_status_idx" ON "CallProposal"("status");

-- CreateIndex
CREATE INDEX "CallProposal_deletedAt_idx" ON "CallProposal"("deletedAt");

-- CreateIndex
CREATE INDEX "CallProposalSlot_proposalId_idx" ON "CallProposalSlot"("proposalId");

-- CreateIndex
CREATE INDEX "CallProposalVote_userId_idx" ON "CallProposalVote"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "CallProposalVote_slotId_userId_key" ON "CallProposalVote"("slotId", "userId");

-- AddForeignKey
ALTER TABLE "CallProposalSlot" ADD CONSTRAINT "CallProposalSlot_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "CallProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallProposalVote" ADD CONSTRAINT "CallProposalVote_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "CallProposalSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
