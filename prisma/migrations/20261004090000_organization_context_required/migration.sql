-- A2: senza contesto nessuna azienda. Il default delle colonne organizationId
-- non ricade più su 'default-organization': una INSERT senza
-- app.organization_id fallisce sul NOT NULL. Piano:
-- docs/superpowers/plans/2026-10-03-multi-azienda-a2.md
CREATE OR REPLACE FUNCTION hub_current_organization_id() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.organization_id', true), '') $$;
