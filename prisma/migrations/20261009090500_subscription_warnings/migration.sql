-- Ultima soglia di avviso di fine prova inviata (7, 3 o 1 giorni), per mandarne uno solo per soglia.
ALTER TABLE "Subscription" ADD COLUMN "lastWarningDays" INTEGER;
