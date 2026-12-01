import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Creazione/voto/consultazione: livello "write" sul modulo. */
export function canManageCallProposals(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "call_proposals", "write");
}

/**
 * Conferma/annullamento: chi ha "manage" oppure il creatore della proposta,
 * sempre dentro il modulo. Senza il livello "write" il creatore non gestisce
 * più le sue proposte.
 */
export function canConfirmOrCancelProposal(
  actor: AuthUser,
  createdById: string | null,
): boolean {
  return (
    hasModuleAccess(actor, "call_proposals", "manage") ||
    (createdById === actor.id && canManageCallProposals(actor))
  );
}
