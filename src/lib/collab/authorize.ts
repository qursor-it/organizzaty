import { canAccessItem, hasModuleAccess, type AuthUser } from "@/lib/permissions";
import { canEditNote, canViewNote } from "@/modules/notes/note.permissions";
import type { CollabField } from "./registry";

/**
 * Autorizzazione per i campi collaborativi (editing realtime via Yjs).
 *
 * Framework-free: nessun import Next/React, per poter girare anche nel
 * sidecar Node (Fase 1) quando autorizza l'upgrade websocket di una stanza.
 *
 * Forma minima del genitore (Note/Task/Quote/...) necessaria per valutare la
 * policy: proprietario e assegnatario, letti dalle colonne indicate da
 * `field.ownerColumn`/`field.assignedColumn` e passati qui già normalizzati.
 */
interface CollabParent {
  ownerId?: string | null;
  assignedToId?: string | null;
  /** Solo per `itemPolicy: "noteVisibility"` (Note.isPublic). */
  isPublic?: boolean | null;
  /** Solo per `itemPolicy: "noteVisibility"` (Note.allowedViewerIds). */
  allowedViewerIds?: string[] | null;
}

/**
 * Ricostruisce la forma `NoteVisibility` attesa dai predicati di note.permissions
 * a partire dal parent normalizzato. `ownerId` è `Note.authorId`; se manca (parent
 * assente) usa una stringa vuota che non coinciderà con nessun `user.id`.
 */
function toNoteVisibility(parent: CollabParent | null) {
  return {
    authorId: parent?.ownerId ?? "",
    isPublic: parent?.isPublic ?? false,
    allowedViewerIds: parent?.allowedViewerIds ?? [],
  };
}

/**
 * Autorizzazione in mutazione (editing) di un campo collaborativo, per
 * `itemPolicy`:
 *
 * - "moduleOnly": basta il livello "write" sul modulo (progetti, clienti,
 *   lead, preventivi, fatture, spese, costi fissi, entrate ricorrenti — campi
 *   senza nozione di autore/owner).
 * - "creatorOrManage": chi ha "manage" sul modulo, oppure l'autore/creatore
 *   dell'entità. Usato dalle comunicazioni.
 * - "noteVisibility": visibilità per-nota (privacy vera). Delega direttamente a
 *   canViewNote/canEditNote (src/modules/notes/note.permissions.ts) per garantire
 *   parità di regola tra editing realtime e mutation REST/Server Action: autore o
 *   utente autorizzato modificano; su note pubbliche anche chi ha "manage"; nessun
 *   bypass admin su note private.
 * - "privacy": mirror esatto della regola di modifica sui Task privati
 *   (vedi task.service.ts::updateTask, che combina `canManageTasks` con
 *   `assertCanAccessTask`/`toOwnableTask` — equivalente a
 *   `canAccessItem(actor, "tasks", toOwnableTask(task), "write")`). Riusa
 *   `canAccessItem` direttamente invece di reimplementare la regola: un task
 *   pubblico (ownerId null) è modificabile da chiunque abbia "write" sul
 *   modulo, un task privato solo da owner/assignee (oltre a chi ha "manage").
 */
export function canEditCollabField(
  user: AuthUser,
  field: CollabField,
  parent: CollabParent | null,
): boolean {
  switch (field.itemPolicy) {
    case "moduleOnly":
      return hasModuleAccess(user, field.module, "write");
    case "creatorOrManage":
      return (
        hasModuleAccess(user, field.module, "manage") ||
        (parent?.ownerId != null && parent.ownerId === user.id)
      );
    case "noteVisibility":
      // Parità esatta con canEditNote (src/modules/notes/note.permissions.ts):
      // autore, utente autorizzato (co-editing), o manage solo su note pubbliche.
      return canEditNote(user, toNoteVisibility(parent));
    case "privacy": {
      const ownerId = parent?.ownerId ?? null;
      const assignedToId = parent?.assignedToId ?? null;
      return canAccessItem(
        user,
        field.module,
        { ownerId, assignedToId, isPrivate: ownerId !== null },
        "write",
      );
    }
    default: {
      // Esaustività: se in futuro si aggiunge un itemPolicy, TypeScript segnala
      // qui il branch mancante invece di fallire silenziosamente in produzione.
      const exhaustive: never = field.itemPolicy;
      throw new Error(`itemPolicy non gestita: ${exhaustive}`);
    }
  }
}

/**
 * Autorizzazione in sola lettura (connessione viewer-only), policy-aware:
 *
 * - "privacy": mirror della regola di lettura sui Task privati (vedi
 *   task.service.ts::getTask → assertCanAccessTask, ossia
 *   `canAccessItem(actor, "tasks", toOwnableTask(task), "read")`). Un task
 *   privato (ownerId != null) è leggibile solo da owner/assignee, oltre a chi
 *   ha "manage" sul modulo — altrimenti un utente con solo "tasks:read"
 *   potrebbe aprire una stanza websocket in sola lettura e leggere la
 *   descrizione di un task che l'app gli nasconderebbe (NotFoundError).
 * - "creatorOrManage" e "moduleOnly": la sola appartenenza al modulo basta per
 *   la lettura (l'item resta visibile a chiunque abbia accesso al modulo).
 */
export function canViewCollabField(
  user: AuthUser,
  field: CollabField,
  parent: CollabParent | null,
): boolean {
  if (field.itemPolicy === "privacy") {
    const ownerId = parent?.ownerId ?? null;
    return canAccessItem(
      user,
      field.module,
      { ownerId, assignedToId: parent?.assignedToId ?? null, isPrivate: ownerId !== null },
      "read",
    );
  }
  if (field.itemPolicy === "noteVisibility") {
    // Parità esatta con canViewNote: una nota privata è apribile via WS solo da
    // autore/utenti autorizzati, mai da un semplice notes:read (privacy vera).
    return canViewNote(user, toNoteVisibility(parent));
  }
  return hasModuleAccess(user, field.module, "read");
}
