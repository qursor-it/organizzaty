import { hasModuleAccess, type AuthUser } from "@/lib/permissions";

/**
 * Permessi del doc-import.
 *
 * Nessun `ModuleKey` nuovo: l'import non è un dominio a sé, è un modo diverso
 * di scrivere task e note. I dati restano governati dai moduli che li
 * possiedono, quindi il permesso è la congiunzione dei loro — chi può
 * importare deve poter scrivere in entrambi. Un `ModuleKey` dedicato
 * introdurrebbe un secondo cancello che può divergere da quelli veri: uno con
 * "import: write" e "tasks: read" scriverebbe task che non gli competono.
 *
 * La congiunzione (e non la disgiunzione) anche per i documenti che portano
 * solo task o solo la nota: il contratto ammette entrambi, e concedere
 * l'ingresso in base al payload renderebbe il permesso dipendente dall'input.
 */
export function canImportDocuments(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "tasks", "write") && hasModuleAccess(actor, "notes", "write");
}
