import { type AuthUser, hasModuleAccess } from "@/lib/permissions";
import { ECONOMIC_ENTITY_TYPES } from "./attachment.schema";

/** Upload/eliminazione: livello "write" sul modulo (gestione entità collegata in V1). */
export function canUploadAttachment(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "attachments", "write");
}

/** Download/lettura: entità economiche richiedono "manage", altrimenti "read" basta. */
export function canDownloadAttachment(
  actor: AuthUser,
  entityType: string,
): boolean {
  if (ECONOMIC_ENTITY_TYPES.has(entityType)) {
    return hasModuleAccess(actor, "attachments", "manage");
  }
  return hasModuleAccess(actor, "attachments", "read");
}

/** Vista documentale globale (/dashboard/file, riepilogo spazio): livello "read". */
export function canViewFileManager(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "attachments", "read");
}

/** Caricamento diretto (senza entità collegata): stesso livello dell'upload normale. */
export function canUploadDirectFile(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "attachments", "write");
}

/**
 * Operazioni sul singolo file già caricato (sposta/rinomina/elimina): chi l'ha
 * caricato, oppure chi gestisce il modulo. `uploadedById` null (upload di
 * servizio/import) resta gestibile solo con "manage". La visibilità della
 * cartella che contiene il file è un controllo a parte, nel service.
 */
function isUploaderOrManager(
  actor: AuthUser,
  file: { uploadedById: string | null },
): boolean {
  return (
    (file.uploadedById !== null && file.uploadedById === actor.id) ||
    hasModuleAccess(actor, "attachments", "manage")
  );
}

export function canMoveFile(
  actor: AuthUser,
  file: { uploadedById: string | null },
): boolean {
  return isUploaderOrManager(actor, file);
}

export function canRenameFile(
  actor: AuthUser,
  file: { uploadedById: string | null },
): boolean {
  return isUploaderOrManager(actor, file);
}

/** Eliminazione di un caricamento diretto: stessa regola di sposta/rinomina. */
export function canDeleteDirectFile(
  actor: AuthUser,
  file: { uploadedById: string | null },
): boolean {
  return isUploaderOrManager(actor, file);
}
