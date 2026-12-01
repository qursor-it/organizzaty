-- Rate limit condiviso tra le istanze dell'app (fase B3).
-- UNLOGGED: niente WAL, scritture veloci; dopo un crash di Postgres la tabella si
-- svuota e le finestre in corso ripartono da zero, ed e' accettabile per un contatore.
-- Non ha organizationId ne' policy RLS: la usa solo il ruolo piattaforma (platformDb),
-- anche senza contesto d'azienda (login, rotte pubbliche). Fuori da schema.prisma.
-- "resetAt" e' in millisecondi epoch (BIGINT) per non dipendere dal fuso della sessione.
CREATE UNLOGGED TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" BIGINT NOT NULL,
    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket"("resetAt");
