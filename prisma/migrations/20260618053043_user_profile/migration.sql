-- CreateEnum
CREATE TYPE "TaxRegime" AS ENUM ('forfettario', 'ordinario', 'altro');

-- CreateTable
CREATE TABLE "UserProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "displayName" TEXT,
    "vatNumber" TEXT,
    "taxCode" TEXT,
    "taxRegime" "TaxRegime" NOT NULL DEFAULT 'ordinario',
    "contributoPrevidenzialeRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "invoicePrefix" TEXT,
    "invoiceCurrentYear" INTEGER,
    "invoiceNextSequence" INTEGER NOT NULL DEFAULT 1,
    "defaultMoneyAccountId" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "website" TEXT,
    "pec" TEXT,
    "sdi" TEXT,
    "addressLine1" TEXT,
    "addressLine2" TEXT,
    "city" TEXT,
    "postalCode" TEXT,
    "province" TEXT,
    "country" TEXT DEFAULT 'IT',
    "iban" TEXT,
    "bankName" TEXT,
    "logoUrl" TEXT,
    "signatureUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserProfile_userId_key" ON "UserProfile"("userId");

-- AddForeignKey
ALTER TABLE "UserProfile" ADD CONSTRAINT "UserProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
