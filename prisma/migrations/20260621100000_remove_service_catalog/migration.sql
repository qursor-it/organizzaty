-- AlterTable
ALTER TABLE "InvoiceLine" DROP COLUMN "serviceItemId";

-- AlterTable
ALTER TABLE "QuoteLine" DROP COLUMN "serviceItemId";

-- DropTable
DROP TABLE "ServiceItem";

-- DropEnum
DROP TYPE "ServiceUnit";
