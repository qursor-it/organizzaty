import { type AuthUser } from "@/lib/permissions";
import { canEditWorkspace } from "@/modules/workspaces/workspace.permissions";

/**
 * Gestione delle colonne (crea/rinomina/riordina/elimina/completamento): stesso
 * permesso di modifica del workspace a cui appartengono. Un workspace privato
 * resta gestibile solo dal creatore (oltre a chi ha "manage").
 */
export function canManageColumns(
  actor: AuthUser,
  ws: { createdById: string; isPrivate: boolean },
): boolean {
  return canEditWorkspace(actor, ws);
}
