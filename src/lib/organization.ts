/**
 * L'azienda nei dati (docs/roadmap/v2/PIANI_E_MULTI_AZIENDA.md, 7.1).
 *
 * In A1 ogni database ha una sola azienda, con questo id fisso: la crea la
 * migration 20261003100000_organizations.
 * L'azienda di chi sta lavorando si legge con `currentOrganizationId()` di
 * organization-context.ts.
 */
export const DEFAULT_ORGANIZATION_ID = "default-organization";
