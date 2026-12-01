import { PermissionDeniedError } from "@/lib/errors";
import { type AuthUser, isOwner } from "@/lib/permissions";

/** Importare un archivio nell'azienda: solo l'owner, e solo dall'app (mai con un token). */
export function canImportOrganization(actor: AuthUser): boolean {
  return isOwner(actor);
}

export function requireImportSessionActor(actor: AuthUser): void {
  if (actor.via !== "ui") {
    throw new PermissionDeniedError("L'importazione dell'azienda si fa solo dall'app, non con un token");
  }
}
