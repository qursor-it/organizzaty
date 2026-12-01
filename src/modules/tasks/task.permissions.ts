import { type AuthUser, canAccessItem, hasModuleAccess } from "@/lib/permissions";

/** Creazione/modifica task: livello "write" sul modulo (feature 05). */
export function canManageTasks(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "tasks", "write");
}

/** Assegnare un task ad un altro utente: livello "manage" sul modulo. */
export function canAssignToOthers(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "tasks", "manage");
}

/** Archiviare un task: livello "manage" sul modulo. */
export function canArchiveTasks(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "tasks", "manage");
}

export function canReadTasks(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "tasks", "read");
}

/** Adatta un Task sulla forma OwnableItem richiesta da canAccessItem/assertCanAccessItem. */
export function toOwnableTask(task: {
  ownerId: string | null;
  assignedToId?: string | null;
}) {
  return {
    ownerId: task.ownerId,
    assignedToId: task.assignedToId,
    isPrivate: task.ownerId !== null,
  };
}

/**
 * Accesso a un singolo task in base alla privacy: i task privati (ownerId
 * valorizzato) sono visibili solo al proprietario/assegnatario, oltre a chi
 * ha "manage" sul modulo tasks (owner/admin per default — vedi
 * canAccessItem: chi gestisce il modulo bypassa sempre la privacy di un
 * item, comportamento uniforme in tutta l'app). I task pubblici (ownerId
 * null) sono accessibili a chiunque abbia almeno "read".
 */
export function canAccessTask(
  actor: AuthUser,
  task: { ownerId: string | null; assignedToId?: string | null },
): boolean {
  return canAccessItem(actor, "tasks", toOwnableTask(task), "read");
}
