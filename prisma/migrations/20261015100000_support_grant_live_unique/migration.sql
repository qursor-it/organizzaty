-- Un solo consenso vivo del supporto per azienda, garantito dal database (C1).
-- Fin qui la unicita' era del servizio (revoca e ricrea nella stessa transazione); con la
-- registrazione aperta due richieste insieme non devono poter lasciare due consensi vivi.

-- La tabella ha la RLS forzata: se la migration non e' girata da un ruolo che salta la RLS
-- (superutente o BYPASSRLS, come gli altri backfill dopo la RLS) fallisce invece di non vedere le righe.
SET LOCAL row_security = off;

-- Prima si revocano i doppi eventualmente gia' presenti, tenendo il piu' recente per azienda
-- (a parita' di grantedAt vince l'id piu' grande). revokedById resta nullo: lo ha fatto la migration.
UPDATE "SupportAccessGrant" g
   SET "revokedAt" = now()
 WHERE g."revokedAt" IS NULL
   AND EXISTS (
     SELECT 1 FROM "SupportAccessGrant" n
      WHERE n."organizationId" = g."organizationId"
        AND n."revokedAt" IS NULL
        AND (n."grantedAt", n."id") > (g."grantedAt", g."id")
   );

-- Indice unico parziale: Prisma non sa esprimerlo nello schema (vedi docs/DATABASE.md).
CREATE UNIQUE INDEX "SupportAccessGrant_live_per_org" ON "SupportAccessGrant"("organizationId") WHERE "revokedAt" IS NULL;
