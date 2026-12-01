-- Policy di sola lettura su "User" (C1, task 11c).
-- Un utente e' globale (puo' stare in piu' aziende), quindi non ha organizationId e non
-- segue hub_organization_isolation: e' visibile all'azienda del contesto solo se ha una
-- Membership in quell'azienda (anche disattivato). Fuori contesto
-- hub_current_organization_id() e' NULL: zero righe, fail chiuso.
-- SELECT e UPDATE (USING e WITH CHECK). Nessuna policy per INSERT e DELETE: hub_app non
-- crea ne' cancella utenti, ogni creazione passa da platformDb (hub_platform, BYPASSRLS).
-- Il proprietario delle tabelle (superuser nel desktop) e hub_platform ignorano la policy.
-- La sottoquery usa l'indice unico Membership(organizationId, userId) e, a sua volta, la
-- policy di Membership (stesso valore del contesto): nessuna ricorsione.

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;

CREATE POLICY hub_user_visibility ON "User" FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM "Membership" m
    WHERE m."userId" = "User"."id" AND m."organizationId" = (SELECT hub_current_organization_id())
  ));

CREATE POLICY hub_user_visibility_update ON "User" FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM "Membership" m
    WHERE m."userId" = "User"."id" AND m."organizationId" = (SELECT hub_current_organization_id())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "Membership" m
    WHERE m."userId" = "User"."id" AND m."organizationId" = (SELECT hub_current_organization_id())
  ));
