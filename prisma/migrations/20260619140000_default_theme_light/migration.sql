-- AlterTable
ALTER TABLE "AppSettings" ALTER COLUMN "defaultTheme" SET DEFAULT 'light';

-- Allinea il singleton esistente al nuovo default (solo se era sul vecchio default 'system')
UPDATE "AppSettings" SET "defaultTheme" = 'light' WHERE "id" = 'singleton' AND "defaultTheme" = 'system';
