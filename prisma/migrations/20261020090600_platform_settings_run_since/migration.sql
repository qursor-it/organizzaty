-- Cancellazione (C2): quando l'esecuzione e' stata accesa l'ultima volta. Additiva, nullable.
-- Una richiesta scaduta parte solo con un avviso di 1 giorno accodato dopo questa data.

ALTER TABLE "PlatformSettings" ADD COLUMN "deletionRunEnabledSince" TIMESTAMP(3);
