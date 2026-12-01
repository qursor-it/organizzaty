"use server";

import { requireUser } from "@/lib/auth";
import { wallTimeToUtc } from "@/lib/datetime";
import { messageFromError } from "@/lib/errors";
import {
  addSlotsToProposal,
  cancelProposal,
  confirmSlot,
  createProposal,
  voteOnSlot,
} from "@/modules/call-proposals/call-proposal.service";

export interface ProposalState {
  error?: string;
  success?: string;
  publicToken?: string;
}

/** Righe slot inviate come coppie parallele slotStart[]/slotEnd[] (datetime-local, ora Rome). */
function parseSlots(formData: FormData): { startAt: string; endAt: string }[] {
  const starts = formData.getAll("slotStart").map(String);
  const ends = formData.getAll("slotEnd").map(String);
  return starts
    .map((startAt, i) => ({ startAt, endAt: ends[i] ?? "" }))
    .filter((s) => s.startAt && s.endAt)
    .map((s) => ({
      startAt: wallTimeToUtc(s.startAt).toISOString(),
      endAt: wallTimeToUtc(s.endAt).toISOString(),
    }));
}

export async function createProposalAction(
  _prev: ProposalState,
  formData: FormData,
): Promise<ProposalState> {
  try {
    const actor = await requireUser();
    const proposal = await createProposal(actor, {
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      clientId: String(formData.get("clientId") ?? ""),
      invitedUserIds: formData.getAll("participantIds").map(String),
      externalGuestEmails: formData.getAll("externalGuestEmails").map(String),
      shareExternally: formData.get("shareExternally") !== null,
      slots: parseSlots(formData),
    });
    return {
      success: "Proposta creata",
      publicToken: proposal.publicToken ?? undefined,
    };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Le azioni sul dettaglio restituiscono l'errore invece di propagarlo: sono
 * operazioni che possono legittimamente perdere una corsa (qualcun altro ha
 * confermato o annullato nel frattempo) e in quel caso l'utente deve leggere
 * un messaggio, non ritrovarsi la pagina sostituita dalla schermata d'errore.
 */
export async function voteOnSlotAction(
  _prev: ProposalState,
  formData: FormData,
): Promise<ProposalState> {
  try {
    const actor = await requireUser();
    const proposalId = String(formData.get("proposalId") ?? "");
    await voteOnSlot(actor, proposalId, {
      slotId: String(formData.get("slotId") ?? ""),
      available: formData.get("available") === "true",
    });
    return { success: "Disponibilità aggiornata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function confirmSlotAction(
  _prev: ProposalState,
  formData: FormData,
): Promise<ProposalState> {
  try {
    const actor = await requireUser();
    const proposalId = String(formData.get("proposalId") ?? "");
    await confirmSlot(actor, proposalId, {
      slotId: String(formData.get("slotId") ?? ""),
    });
    return { success: "Call confermata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function cancelProposalAction(
  _prev: ProposalState,
  formData: FormData,
): Promise<ProposalState> {
  try {
    const actor = await requireUser();
    const proposalId = String(formData.get("proposalId") ?? "");
    await cancelProposal(actor, proposalId);
    return { success: "Proposta annullata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function addSlotsAction(
  _prev: ProposalState,
  formData: FormData,
): Promise<ProposalState> {
  try {
    const actor = await requireUser();
    const proposalId = String(formData.get("proposalId") ?? "");
    await addSlotsToProposal(actor, proposalId, { slots: parseSlots(formData) });
    return { success: "Orari aggiunti" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
