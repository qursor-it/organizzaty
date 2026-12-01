-- Stessa regola di "User" (migration 20261017090000) su "UserProfile" (C1, task 11d):
-- il profilo (firma, id Discord, email di Google Calendar) si vede solo se l'utente ha una
-- Membership nell'azienda del contesto. SELECT, UPDATE (USING e WITH CHECK) e INSERT
-- (WITH CHECK): a differenza di "User", hub_app deve poter creare la riga di profilo, perche'
-- un utente puo' non averla ancora e le upsert del profilo e della firma (user.repository.ts)
-- diventano INSERT ... ON CONFLICT. Nessuna policy per DELETE. platformDb (BYPASSRLS) e il
-- superuser del desktop ignorano la policy; senza contesto zero righe (fail chiuso).

ALTER TABLE "UserProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserProfile" FORCE ROW LEVEL SECURITY;

CREATE POLICY hub_user_profile_visibility ON "UserProfile" FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM "Membership" m
    WHERE m."userId" = "UserProfile"."userId" AND m."organizationId" = (SELECT hub_current_organization_id())
  ));

CREATE POLICY hub_user_profile_visibility_update ON "UserProfile" FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM "Membership" m
    WHERE m."userId" = "UserProfile"."userId" AND m."organizationId" = (SELECT hub_current_organization_id())
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "Membership" m
    WHERE m."userId" = "UserProfile"."userId" AND m."organizationId" = (SELECT hub_current_organization_id())
  ));

CREATE POLICY hub_user_profile_visibility_insert ON "UserProfile" FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM "Membership" m
    WHERE m."userId" = "UserProfile"."userId" AND m."organizationId" = (SELECT hub_current_organization_id())
  ));
