import { type Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type {
  CallProposalWithSlots,
  ListProposalsQuery,
  PaginatedProposals,
} from "./call-proposal.types";

const include = {
  slots: { include: { votes: true } },
} satisfies Prisma.CallProposalInclude;

type ProposalRow = Prisma.CallProposalGetPayload<{ include: typeof include }>;

function mapWithSlots(row: ProposalRow): CallProposalWithSlots {
  return {
    ...row,
    slots: row.slots.map((s) => ({
      id: s.id,
      startAt: s.startAt,
      endAt: s.endAt,
      voterUserIds: s.votes.map((v) => v.userId),
    })),
  };
}

export async function create(data: {
  title: string;
  description?: string | null;
  clientId?: string | null;
  invitedUserIds: string[];
  externalGuestEmails: string[];
  publicToken: string | null;
  createdById: string | null;
  slots: { startAt: Date; endAt: Date }[];
}): Promise<CallProposalWithSlots> {
  const { slots, ...proposal } = data;
  const row = await prisma.callProposal.create({
    data: { ...proposal, slots: { create: slots } },
    include,
  });
  return mapWithSlots(row);
}

/** Aggiunge orari candidati a una proposta esistente, senza toccare i voti già espressi. */
export async function addSlots(
  proposalId: string,
  slots: { startAt: Date; endAt: Date }[],
): Promise<CallProposalWithSlots> {
  const row = await prisma.callProposal.update({
    where: { id: proposalId },
    data: { slots: { create: slots } },
    include,
  });
  return mapWithSlots(row);
}

export async function findById(id: string): Promise<CallProposalWithSlots | null> {
  const row = await prisma.callProposal.findFirst({
    where: { id, deletedAt: null },
    include,
  });
  return row ? mapWithSlots(row) : null;
}

export async function findByToken(
  token: string,
): Promise<CallProposalWithSlots | null> {
  const row = await prisma.callProposal.findFirst({
    where: { publicToken: token, deletedAt: null },
    include,
  });
  return row ? mapWithSlots(row) : null;
}

export async function list(query: ListProposalsQuery): Promise<PaginatedProposals> {
  const where: Prisma.CallProposalWhereInput = { deletedAt: null };
  if (query.clientId) where.clientId = query.clientId;
  if (query.status) where.status = query.status;
  if (query.search) where.title = { contains: query.search, mode: "insensitive" };

  const [rows, total] = await Promise.all([
    prisma.callProposal.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include,
    }),
    prisma.callProposal.count({ where }),
  ]);
  return {
    items: rows.map(mapWithSlots),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/**
 * Proposte pending con almeno uno slot nella finestra [from,to] (per le
 * occorrenze fantasma sul calendario). Ritorna la proposta **intera**, tutti i
 * suoi slot inclusi: lo stesso oggetto alimenta il modal di voto, che deve
 * mostrare l'elenco completo. È il calendario a ritagliare le occorrenze da
 * disegnare sul periodo mostrato.
 */
export async function listPendingInRange(
  from: Date,
  to: Date,
): Promise<CallProposalWithSlots[]> {
  const rows = await prisma.callProposal.findMany({
    where: {
      status: "pending",
      deletedAt: null,
      slots: { some: { startAt: { gte: from, lte: to } } },
    },
    include,
  });
  return rows.map(mapWithSlots);
}

/** Presenza riga = disponibile; il voto "non disponibile" rimuove la riga. */
export async function setVote(
  slotId: string,
  userId: string,
  available: boolean,
): Promise<void> {
  if (available) {
    await prisma.callProposalVote.upsert({
      where: { slotId_userId: { slotId, userId } },
      update: {},
      create: { slotId, userId },
    });
  } else {
    await prisma.callProposalVote.deleteMany({ where: { slotId, userId } });
  }
}

/** Sostituisce l'intero set di slot selezionati dal destinatario esterno. */
export async function setExternalSelection(
  proposalId: string,
  slotIds: string[],
): Promise<void> {
  await prisma.callProposal.update({
    where: { id: proposalId },
    data: { externalSelectedSlotIds: slotIds, externalDeclinedAt: null },
  });
}

export async function markExternalDeclined(proposalId: string): Promise<void> {
  await prisma.callProposal.update({
    where: { id: proposalId },
    data: { externalDeclinedAt: new Date() },
  });
}

/** Il rifiuto precedente non vale più quando arrivano nuovi orari candidati. */
export async function clearExternalDecline(proposalId: string): Promise<void> {
  await prisma.callProposal.update({
    where: { id: proposalId },
    data: { externalDeclinedAt: null },
  });
}

/**
 * Rivendica atomicamente la proposta per la conferma (where status: pending)
 * PRIMA di creare il CalendarEvent, così una doppia conferma simultanea non
 * genera un evento orfano: se torna false, il chiamante deve fermarsi senza
 * aver creato nulla.
 */
export async function claimPending(proposalId: string, slotId: string): Promise<boolean> {
  const result = await prisma.callProposal.updateMany({
    where: { id: proposalId, status: "pending" },
    data: { status: "confirmed", confirmedSlotId: slotId },
  });
  return result.count > 0;
}

/**
 * Compensazione di claimPending: riporta la proposta a pending se la creazione
 * dell'evento fallisce, così non resta "confermata" senza evento — uno stato
 * da cui non si può più né votare, né confermare, né annullare.
 */
export async function releasePending(proposalId: string): Promise<void> {
  await prisma.callProposal.updateMany({
    where: { id: proposalId, status: "confirmed", confirmedEventId: null },
    data: { status: "pending", confirmedSlotId: null },
  });
}

/** Da chiamare solo dopo claimPending, per agganciare l'evento appena creato. */
export async function setConfirmedEvent(
  proposalId: string,
  confirmedEventId: string,
): Promise<CallProposalWithSlots> {
  const row = await prisma.callProposal.update({
    where: { id: proposalId },
    data: { confirmedEventId },
    include,
  });
  return mapWithSlots(row);
}

/** true se annullata da questa chiamata; false se non era pending. */
export async function cancel(proposalId: string): Promise<boolean> {
  const result = await prisma.callProposal.updateMany({
    where: { id: proposalId, status: "pending" },
    data: { status: "cancelled" },
  });
  return result.count > 0;
}
