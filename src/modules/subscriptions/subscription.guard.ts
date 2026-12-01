import { OrganizationImportingError, OrganizationLockedError } from "@/lib/errors";
import { currentWriteExemption } from "@/lib/organization-context";
import { hasRunningImport } from "@/modules/imports/import.repository";
import { getDeletion } from "@/modules/org-deletion/org-deletion.repository";
import { getEntitlements } from "./subscription.entitlements";

/**
 * Rifiuta la scrittura se l'azienda non e' in `trial` o `active`. Lo stato si ricalcola dalle
 * date a ogni chiamata, ma la riga dell'abbonamento e' in cache 15 secondi: un'azienda puo'
 * quindi scrivere fino a 15 secondi dopo la scadenza (o dopo un cambio di stato non
 * invalidato). Con `withWriteExemption("exports", ...)` passano `locked` e `suspended`, e `deleting` solo
 * finche' la Partenza non ha scritto `startedAt` (letto qui, direttamente, mai dalla cache delle entitlement).
 * Con un'importazione `running` (C3) l'azienda e' in sola lettura anche se `writable`, salvo dentro
 * `withWriteExemption("import", ...)`; la riga e' in cache 5 secondi. L'eccezione "import" non apre
 * un'azienda locked, suspended o deleting.
 */
export async function assertOrganizationWritable(organizationId: string): Promise<void> {
  const entitlements = await getEntitlements(organizationId);
  if (entitlements.writable) {
    if (currentWriteExemption() !== "import" && (await hasRunningImport(organizationId))) throw new OrganizationImportingError();
    return;
  }
  const state = entitlements.state as "locked" | "suspended" | "deleting";
  // Creazione di default fatta da una lettura (impostazioni dell'azienda): mai un dato dell'utente.
  if (currentWriteExemption() === "system") return;
  if (currentWriteExemption() === "exports") {
    if (state !== "deleting") return;
    const deletion = await getDeletion(organizationId);
    if (deletion && deletion.startedAt === null && deletion.state === "scheduled") return;
  }
  throw new OrganizationLockedError(state, entitlements.lockedSince);
}
