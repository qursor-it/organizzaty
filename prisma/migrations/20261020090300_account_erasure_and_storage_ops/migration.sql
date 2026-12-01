-- Cancellazione dell'account e coda delle operazioni sullo storage (C2). Tabelle di sola
-- piattaforma, nessuna RLS; hub_app non ha privilegi (PLATFORM_ONLY_TABLES, da rilanciare dopo la migration).
-- Solo AccountErasureToken ha una chiave esterna (verso "User", CASCADE): le altre non ne hanno.

CREATE TABLE "AccountErasureToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountErasureToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AccountErasureToken_tokenHash_key" ON "AccountErasureToken"("tokenHash");

CREATE INDEX "AccountErasureToken_userId_idx" ON "AccountErasureToken"("userId");

ALTER TABLE "AccountErasureToken" ADD CONSTRAINT "AccountErasureToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PendingStorageOp" (
    "id" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "body" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingStorageOp_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PendingStorageOp_key_key" ON "PendingStorageOp"("key");

CREATE TABLE "PendingUserErasure" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "organizationId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingUserErasure_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PendingUserErasure_userId_key" ON "PendingUserErasure"("userId");
