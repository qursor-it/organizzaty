-- Una persona uscita da due aziende dopo il dump ha due eventi nel registro: serve una riga per uscita.
-- NULLS NOT DISTINCT (Postgres 15+): le righe "hard" (organizationId NULL) restano una sola per persona.
DROP INDEX "PendingUserErasure_userId_key";
CREATE UNIQUE INDEX "PendingUserErasure_userId_mode_organizationId_key" ON "PendingUserErasure"("userId", "mode", "organizationId") NULLS NOT DISTINCT;
