/**
 * Prefissi che si possono elencare e cancellare in blocco (C2): `org/<id>/`
 * (quello di `organizationKeyPrefix`) e `platform/erasures/` (il registro
 * delle cancellazioni). Qualunque altra cosa si rifiuta: `""`, `org/` da solo,
 * `..`, un prefisso senza `/` finale. Cancellare tutto il bucket non e'
 * esprimibile.
 */
const ORG_PREFIX = /^org\/[A-Za-z0-9_-]+\/$/;
export const ERASURES_PREFIX = "platform/erasures/";

export function assertAllowedPrefix(prefix: string): void {
  if (prefix === ERASURES_PREFIX || ORG_PREFIX.test(prefix)) return;
  throw new Error(`Prefisso di storage non ammesso: "${prefix}"`);
}
