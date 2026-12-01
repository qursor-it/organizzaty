"use server";

import { messageFromError, NotFoundError } from "@/lib/errors";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import {
  declineProposalPublic,
  selectSlotsPublic,
} from "@/modules/call-proposals/call-proposal.service";

export interface PublicProposalState {
  error?: string;
  success?: string;
}

/**
 * Azioni del link pubblico. Restituiscono l'errore invece di propagarlo: chi
 * apre questo link è un destinatario esterno, e una schermata d'errore di Next
 * al posto della pagina è il peggior biglietto da visita possibile — succede
 * per motivi normalissimi (l'organizzatore ha confermato o annullato mentre
 * la pagina era aperta).
 */
export async function selectSlotsPublicAction(
  _prev: PublicProposalState,
  formData: FormData,
): Promise<PublicProposalState> {
  const token = String(formData.get("token") ?? "");
  return withPublicTokenOrganization(
    "callProposal",
    token,
    async (): Promise<PublicProposalState> => {
      try {
        const slotIds = formData.getAll("slotIds").map(String);
        await selectSlotsPublic(token, { slotIds });
        return { success: "Disponibilità inviata" };
      } catch (error) {
        return { error: messageFromError(error) };
      }
    },
    () => ({ error: messageFromError(new NotFoundError("Proposta non trovata")) }),
  );
}

export async function declineProposalPublicAction(
  _prev: PublicProposalState,
  formData: FormData,
): Promise<PublicProposalState> {
  const token = String(formData.get("token") ?? "");
  return withPublicTokenOrganization(
    "callProposal",
    token,
    async (): Promise<PublicProposalState> => {
      try {
        await declineProposalPublic(token);
        return { success: "Risposta inviata" };
      } catch (error) {
        return { error: messageFromError(error) };
      }
    },
    () => ({ error: messageFromError(new NotFoundError("Proposta non trovata")) }),
  );
}
