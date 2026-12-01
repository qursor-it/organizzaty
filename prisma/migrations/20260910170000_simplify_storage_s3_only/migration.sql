-- Semplifica lo storage: un solo backend S3 generico.
-- Converte le colonne storageBackend da enum a testo e rimuove
-- i campi di configurazione storage da AppSettings.

-- 1. Converti Attachment.storageBackend da enum a text
ALTER TABLE "Attachment" ALTER COLUMN "storageBackend" SET DATA TYPE TEXT;

-- 2. Converti QuotePdf.storageBackend da enum a text
ALTER TABLE "QuotePdf" ALTER COLUMN "storageBackend" SET DATA TYPE TEXT;

-- 3. Rimuovi le colonne storage da AppSettings
ALTER TABLE "AppSettings" DROP COLUMN IF EXISTS "storageBackend";
ALTER TABLE "AppSettings" DROP COLUMN IF EXISTS "r2BucketName";
ALTER TABLE "AppSettings" DROP COLUMN IF EXISTS "r2PublicBaseUrl";
ALTER TABLE "AppSettings" DROP COLUMN IF EXISTS "hetznerBucketName";
ALTER TABLE "AppSettings" DROP COLUMN IF EXISTS "hetznerPublicBaseUrl";
ALTER TABLE "AppSettings" DROP COLUMN IF EXISTS "hetznerRegion";

-- 4. Rimuovi l'enum (non più referenziato da nessuna colonna)
DROP TYPE IF EXISTS "StorageBackend";
