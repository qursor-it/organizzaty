-- AlterTable
ALTER TABLE "AppSettings" ADD COLUMN     "discordEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "discordNotifyTaskAssigned" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "discordWebhookUrl" TEXT;

-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "discordUserId" TEXT;
