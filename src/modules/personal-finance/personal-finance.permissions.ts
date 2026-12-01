import { hasModuleAccess, type AuthUser } from "@/lib/permissions";

/**
 * Permessi della finanza personale.
 *
 * Il modulo controlla solo l'accesso alla FEATURE (pagina/azioni): default
 * "write" per tutti i ruoli attivi. La visibilità dei DATI è privacy vera a
 * livello di riga: ogni record appartiene a un solo utente e ogni query del
 * repository filtra su userId — NESSUN bypass owner/admin/manage (pattern
 * note private). L'owner può disattivare la feature a un utente, ma non può
 * mai leggere i dati di un altro.
 */
export function canUsePersonalFinance(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "personal_finance", "write");
}

/** Privacy vera: un record personale è visibile/modificabile solo dal suo utente. */
export function ownsPersonalRecord(
  actor: AuthUser,
  record: { userId: string },
): boolean {
  return record.userId === actor.id;
}

/**
 * Un conto è VISIBILE qui (saldo mostrato) se è TUO, oppure se hai accesso al
 * modulo money (e quindi vedi già i saldi in /soldi): un member senza accesso
 * ai soldi aziendali non può usare questa pagina per leggerli. Usato solo per
 * decidere se mostrare il saldo di un conto già scelto — la SELEZIONE dei 4
 * slot usa le regole più strette sotto.
 */
export function canPickAccount(
  actor: AuthUser,
  account: { ownerUserId: string | null },
): boolean {
  return account.ownerUserId === actor.id || hasModuleAccess(actor, "money", "read");
}

/** Slot PERSONALE (conto/conto tasse personali): solo i PROPRI conti. */
export function canPickPersonalAccount(
  actor: AuthUser,
  account: { ownerUserId: string | null },
): boolean {
  return account.ownerUserId === actor.id;
}

/** Slot AZIENDALE (conto/conto tasse aziendali): solo conti senza owner, con accesso ai soldi. */
export function canPickCompanyAccount(
  actor: AuthUser,
  account: { ownerUserId: string | null },
): boolean {
  return account.ownerUserId === null && hasModuleAccess(actor, "money", "read");
}
