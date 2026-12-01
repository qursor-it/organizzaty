-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'call_proposal_external_selected';

-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "discordNotifyCallProposalSelected" BOOLEAN NOT NULL DEFAULT false;
