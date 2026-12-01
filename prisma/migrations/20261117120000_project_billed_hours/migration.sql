-- Contatore manuale delle ore già fatturate sul progetto.
ALTER TABLE "Project" ADD COLUMN "billedHours" DECIMAL(8,2) NOT NULL DEFAULT 0;
