import { isModuleDisabledForOrganization } from "@/modules/settings/settings.service";
import crypto from "node:crypto";
import { appUrl } from "@/lib/app-url";
import {
  InvalidStateTransitionError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import * as calendarRepo from "@/modules/calendar/calendar.repository";
import { notifyUsers } from "@/modules/notifications/notification.service";
import * as proposalRepo from "./call-proposal.repository";
import {
  canConfirmOrCancelProposal,
  canManageCallProposals,
} from "./call-proposal.permissions";
import {
  addSlotsSchema,
  confirmSlotSchema,
  createProposalSchema,
  listProposalsQuerySchema,
  MAX_SLOTS,
  selectSlotsSchema,
  voteSchema,
} from "./call-proposal.schema";
import type {
  CallProposalWithSlots,
  PaginatedProposals,
  PublicCallProposal,
  SlotWithVotes,
} from "./call-proposal.types";

/** URL assoluto alla pagina di dettaglio/voto (per link nelle notifiche). */
function proposalDetailUrl(id: string): string {
  return appUrl(`/dashboard/calendario/proposte/${id}`);
}

/**
 * Rivendica e conferma uno slot: crea il CalendarEvent e notifica (in-app +
 * Discord). Condivisa da conferma manuale (confirmSlot) e auto-conferma per consenso
 * unanime (voteOnSlot). Ritorna null se un'altra richiesta ha già confermato
 * nel frattempo (niente evento orfano da una doppia conferma simultanea).
 */
async function finalizeConfirmedSlot(
  proposal: CallProposalWithSlots,
  slot: SlotWithVotes,
  participantIds: string[],
  notifiedByUserId: string,
): Promise<CallProposalWithSlots | null> {
  const claimed = await proposalRepo.claimPending(proposal.id, slot.id);
  if (!claimed) return null;

  // Dalla rivendicazione in poi la proposta è già "confirmed" in DB: se la
  // creazione dell'evento fallisce va rimessa pending, altrimenti resta in uno
  // stato morto (non più votabile, confermabile o annullabile).
  let event;
  try {
    event = await calendarRepo.create({
      title: proposal.title,
      description: proposal.description,
      startAt: slot.startAt,
      endAt: slot.endAt,
      allDay: false,
      clientId: proposal.clientId,
      createdById: proposal.createdById,
      participantIds,
      externalGuestEmails: proposal.externalGuestEmails,
    });
  } catch (error) {
    await proposalRepo.releasePending(proposal.id);
    throw error;
  }

  const confirmed = await proposalRepo.setConfirmedEvent(proposal.id, event.id);

  await notifyUsers(
    {
      type: "call_proposal_confirmed",
      proposalId: confirmed.id,
      proposalTitle: confirmed.title,
      confirmedStartAt: slot.startAt,
      proposalUrl: proposalDetailUrl(confirmed.id),
      invitedUserIds: confirmed.invitedUserIds,
      createdByUserId: notifiedByUserId,
    },
    { actorId: notifiedByUserId },
  );

  return confirmed;
}

/**
 * Una proposta ancora aperta di cui sono passati tutti gli orari candidati è
 * scaduta: il link non deve più mostrare un form che non serve a niente, e il
 * server non deve accettare risposte che porterebbero a un evento nel passato.
 */
export function isProposalExpired(proposal: CallProposalWithSlots): boolean {
  if (proposal.status !== "pending" || proposal.slots.length === 0) return false;
  const now = Date.now();
  return proposal.slots.every((s) => s.endAt.getTime() <= now);
}

function requireAnswerable(proposal: CallProposalWithSlots): void {
  if (proposal.status !== "pending") {
    throw new InvalidStateTransitionError("La proposta non è più modificabile");
  }
  if (isProposalExpired(proposal)) {
    throw new InvalidStateTransitionError(
      "Gli orari proposti sono passati: chiedi all'organizzatore di proporne di nuovi",
    );
  }
}

function toPublic(proposal: CallProposalWithSlots): PublicCallProposal {
  return {
    id: proposal.id,
    title: proposal.title,
    description: proposal.description,
    status: proposal.status,
    expired: isProposalExpired(proposal),
    externalSelectedSlotIds: proposal.externalSelectedSlotIds,
    externalDeclinedAt: proposal.externalDeclinedAt,
    confirmedSlotId: proposal.confirmedSlotId,
    slots: proposal.slots
      .map((s) => ({ id: s.id, startAt: s.startAt, endAt: s.endAt }))
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime()),
  };
}

// --- Autenticate -----------------------------------------------------------

export async function listProposals(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedProposals> {
  requirePermission(canManageCallProposals(actor));
  return proposalRepo.list(listProposalsQuerySchema.parse(query ?? {}));
}

/** Proposte pending nella finestra data, per le occorrenze fantasma sul calendario. */
export async function listPendingProposalsInRange(
  actor: AuthUser,
  from: Date,
  to: Date,
): Promise<CallProposalWithSlots[]> {
  requirePermission(canManageCallProposals(actor));
  return proposalRepo.listPendingInRange(from, to);
}

export async function getProposal(
  actor: AuthUser,
  id: string,
): Promise<CallProposalWithSlots> {
  requirePermission(canManageCallProposals(actor));
  const proposal = await proposalRepo.findById(id);
  if (!proposal) throw new NotFoundError("Proposta non trovata");
  return proposal;
}

export async function createProposal(
  actor: AuthUser,
  input: unknown,
): Promise<CallProposalWithSlots> {
  requirePermission(canManageCallProposals(actor));
  const data = createProposalSchema.parse(input);
  const publicToken = data.shareExternally
    ? crypto.randomBytes(24).toString("base64url")
    : null;

  const proposal = await proposalRepo.create({
    title: data.title,
    description: data.description ?? null,
    clientId: data.clientId ?? null,
    invitedUserIds: data.invitedUserIds ?? [],
    externalGuestEmails: data.externalGuestEmails ?? [],
    publicToken,
    createdById: actor.id,
    slots: data.slots,
  });

  // Notifica sempre (anche senza interessati interni taggati), col link per
  // votare: chiunque veda il canale sa che c'è una proposta da confermare.
  await notifyUsers(
    {
      type: "call_proposal_created",
      proposalId: proposal.id,
      proposalTitle: proposal.title,
      proposalUrl: proposalDetailUrl(proposal.id),
      invitedUserIds: proposal.invitedUserIds,
      createdByUserId: actor.id,
    },
    { actorId: actor.id },
  );
  return proposal;
}

/**
 * Aggiunge orari candidati a una proposta ancora aperta. Serve quando il
 * destinatario risponde "nessuno di questi va bene": invece di buttare via la
 * proposta (e i voti già raccolti) si allarga il ventaglio sullo stesso link
 * pubblico, che resta valido.
 */
export async function addSlotsToProposal(
  actor: AuthUser,
  proposalId: string,
  input: unknown,
): Promise<CallProposalWithSlots> {
  const proposal = await proposalRepo.findById(proposalId);
  if (!proposal) throw new NotFoundError("Proposta non trovata");
  requirePermission(canConfirmOrCancelProposal(actor, proposal.createdById));
  if (proposal.status !== "pending") {
    throw new InvalidStateTransitionError("La proposta non è più modificabile");
  }

  const { slots } = addSlotsSchema.parse(input);
  if (proposal.slots.length + slots.length > MAX_SLOTS) {
    throw new ValidationError(
      `Una proposta può avere al massimo ${MAX_SLOTS} orari candidati (ne ha già ${proposal.slots.length})`,
    );
  }
  const esistenti = new Set(
    proposal.slots.map((s) => `${s.startAt.getTime()}-${s.endAt.getTime()}`),
  );
  if (slots.some((s) => esistenti.has(`${s.startAt.getTime()}-${s.endAt.getTime()}`))) {
    throw new ValidationError("Questo orario è già tra i candidati");
  }

  const updated = await proposalRepo.addSlots(proposalId, slots);

  // Il rifiuto precedente non vale più sui nuovi orari: si riapre la partita e
  // si avvisa chi era stato taggato, altrimenti l'aggiunta resta invisibile.
  if (proposal.externalDeclinedAt) {
    await proposalRepo.clearExternalDecline(proposalId);
  }
  await notifyUsers(
    {
      type: "call_proposal_created",
      proposalId: updated.id,
      proposalTitle: updated.title,
      proposalUrl: proposalDetailUrl(updated.id),
      invitedUserIds: updated.invitedUserIds,
      createdByUserId: actor.id,
    },
    { actorId: actor.id },
  );
  return updated;
}

export async function voteOnSlot(
  actor: AuthUser,
  proposalId: string,
  input: unknown,
): Promise<void> {
  requirePermission(canManageCallProposals(actor));
  const proposal = await proposalRepo.findById(proposalId);
  if (!proposal) throw new NotFoundError("Proposta non trovata");
  if (proposal.status !== "pending") {
    throw new InvalidStateTransitionError("La proposta non è più modificabile");
  }
  const { slotId, available } = voteSchema.parse(input);
  const slot = proposal.slots.find((s) => s.id === slotId);
  if (!slot) {
    throw new ValidationError("Slot non appartenente a questa proposta");
  }
  await proposalRepo.setVote(slotId, actor.id, available);

  // Consenso unanime: se con questo voto TUTTI gli interessati interni
  // risultano disponibili per questo slot, si conferma da sé (il creatore
  // può comunque confermare manualmente un altro slot in qualsiasi momento).
  if (available && proposal.invitedUserIds.length > 0) {
    const voters = new Set(slot.voterUserIds);
    voters.add(actor.id);
    const unanimous = proposal.invitedUserIds.every((uid) => voters.has(uid));
    if (unanimous) {
      await finalizeConfirmedSlot(
        proposal,
        slot,
        [...voters],
        proposal.createdById ?? actor.id,
      );
    }
  }
}

export async function confirmSlot(
  actor: AuthUser,
  proposalId: string,
  input: unknown,
): Promise<CallProposalWithSlots> {
  const proposal = await proposalRepo.findById(proposalId);
  if (!proposal) throw new NotFoundError("Proposta non trovata");
  requirePermission(canConfirmOrCancelProposal(actor, proposal.createdById));
  if (proposal.status !== "pending") {
    throw new InvalidStateTransitionError("La proposta non è più pending");
  }
  const { slotId } = confirmSlotSchema.parse(input);
  const slot = proposal.slots.find((s) => s.id === slotId);
  if (!slot) throw new ValidationError("Slot non appartenente a questa proposta");

  // Chi era stato taggato come interessato resta nell'evento anche se non ha
  // votato: il voto dice "sono disponibile", non "voglio partecipare".
  const participantIds = [
    ...new Set([...proposal.invitedUserIds, ...slot.voterUserIds]),
  ];
  const confirmed = await finalizeConfirmedSlot(proposal, slot, participantIds, actor.id);
  if (!confirmed) {
    throw new InvalidStateTransitionError(
      "La proposta è già stata confermata o annullata",
    );
  }
  return confirmed;
}

export async function cancelProposal(actor: AuthUser, proposalId: string): Promise<void> {
  const proposal = await proposalRepo.findById(proposalId);
  if (!proposal) throw new NotFoundError("Proposta non trovata");
  requirePermission(canConfirmOrCancelProposal(actor, proposal.createdById));
  if (proposal.status !== "pending") {
    throw new InvalidStateTransitionError("La proposta non è più pending");
  }
  await proposalRepo.cancel(proposalId);
}

// --- Pubbliche (solo token, nessun actor) -----------------------------------

/** La proposta del link; con le proposte di call spente dall'azienda il link non esiste più. */
async function findPublicByToken(token: string) {
  if (await isModuleDisabledForOrganization("call_proposals")) return null;
  return proposalRepo.findByToken(token);
}

export async function getPublicProposal(token: string): Promise<PublicCallProposal> {
  const proposal = await findPublicByToken(token);
  if (!proposal) throw new NotFoundError("Proposta non trovata");
  return toPublic(proposal);
}

export async function selectSlotsPublic(
  token: string,
  input: unknown,
): Promise<PublicCallProposal> {
  const proposal = await findPublicByToken(token);
  if (!proposal) throw new NotFoundError("Proposta non trovata");
  requireAnswerable(proposal);
  const { slotIds } = selectSlotsSchema.parse(input);
  const validSlotIds = new Set(proposal.slots.map((s) => s.id));
  if (!slotIds.every((id) => validSlotIds.has(id))) {
    throw new ValidationError("Slot non appartenente a questa proposta");
  }
  await proposalRepo.setExternalSelection(proposal.id, slotIds);

  // Proposta a orario unico: l'accettazione del destinatario è già la conferma,
  // non c'è nulla da scegliere. Con più orari resta all'organizzatore decidere
  // quale confermare, e qui si limita ad avvisarlo che è arrivata una risposta.
  const soloOrario =
    proposal.slots.length === 1 && slotIds.length === 1
      ? proposal.slots[0]
      : null;
  if (soloOrario) {
    const confermata = await finalizeConfirmedSlot(
      proposal,
      soloOrario,
      proposal.invitedUserIds,
      proposal.createdById ?? "",
    );
    if (confermata) return toPublic(confermata);
  } else {
    await notifyExternalReply(proposal, "selected");
  }

  const updated = await proposalRepo.findByToken(token);
  return toPublic(updated!);
}

/**
 * Avvisa gli interessati interni che il destinatario esterno ha risposto.
 * Nessun actor autenticato qui (guest senza account): niente `opts.actorId` da
 * escludere, la notifica va a tutti gli interessati.
 */
async function notifyExternalReply(
  proposal: CallProposalWithSlots,
  kind: "selected" | "declined",
): Promise<void> {
  if (proposal.invitedUserIds.length === 0 && !proposal.createdById) return;
  await notifyUsers({
    type:
      kind === "declined"
        ? "call_proposal_declined"
        : "call_proposal_external_selected",
    proposalId: proposal.id,
    proposalTitle: proposal.title,
    proposalUrl: proposalDetailUrl(proposal.id),
    invitedUserIds: proposal.invitedUserIds,
    createdByUserId: proposal.createdById ?? "",
  });
}

export async function declineProposalPublic(token: string): Promise<PublicCallProposal> {
  const proposal = await findPublicByToken(token);
  if (!proposal) throw new NotFoundError("Proposta non trovata");
  requireAnswerable(proposal);
  await proposalRepo.markExternalDeclined(proposal.id);
  await notifyExternalReply(proposal, "declined");
  const updated = await proposalRepo.findByToken(token);
  return toPublic(updated!);
}
