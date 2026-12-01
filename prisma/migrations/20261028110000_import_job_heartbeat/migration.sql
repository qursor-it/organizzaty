-- Importazione: ingresso in coda e ultimo segno di vita del job, per il recupero dei job fermi.
ALTER TABLE "ImportJob"
  ADD COLUMN "queuedAt" TIMESTAMP(3),
  ADD COLUMN "heartbeatAt" TIMESTAMP(3);
