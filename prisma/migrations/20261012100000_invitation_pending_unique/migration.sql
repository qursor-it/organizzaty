-- Un solo invito `pending` per (azienda, email): finora era solo una regola del servizio, e due
-- richieste insieme potevano lasciarne due. Prima dell'indice si revocano i doppi esistenti,
-- tenendo il piu' recente (a parita' di data, l'id piu' alto).
UPDATE "Invitation" SET "status" = 'revoked', "updatedAt" = now()
WHERE "status" = 'pending'
  AND EXISTS (
    SELECT 1 FROM "Invitation" newer
    WHERE newer."organizationId" = "Invitation"."organizationId"
      AND newer."email" = "Invitation"."email"
      AND newer."status" = 'pending'
      AND (newer."createdAt", newer."id") > ("Invitation"."createdAt", "Invitation"."id")
  );

CREATE UNIQUE INDEX "Invitation_pending_per_email" ON "Invitation"("organizationId", "email") WHERE "status" = 'pending';
