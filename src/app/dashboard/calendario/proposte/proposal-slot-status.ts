import { dayKeyInTz, formatRome, timeInRome } from "@/lib/datetime";
import type { CallProposalWithSlots, SlotWithVotes } from "@/modules/call-proposals/call-proposal.types";

/**
 * Logica pura (nessuna JSX) sulla presentazione degli orari candidati:
 * condivisa dal dettaglio a pagina intera e dal dialog di voto compatto, così
 * le due UI non possono disallinearsi su cosa vuol dire "sta per confermarsi
 * da solo" o "quanti sono disponibili".
 */

type ProposalForStatus = Pick<
  CallProposalWithSlots,
  "status" | "invitedUserIds" | "externalSelectedSlotIds"
>;
type SlotForStatus = Pick<SlotWithVotes, "id" | "voterUserIds">;

/** Orari in ordine cronologico: lettura naturale, prima il più vicino. */
export function sortedSlots<T extends { startAt: Date }>(slots: T[]): T[] {
  return [...slots].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * Copia UI di isProposalExpired() in call-proposal.service.ts (che resta la
 * fonte di verità lato server): i client component non possono importare il
 * service, perché trascinerebbe Prisma nel bundle browser.
 */
export function proposalExpired(
  proposal: Pick<CallProposalWithSlots, "status"> & { slots: { endAt: Date }[] },
): boolean {
  if (proposal.status !== "pending" || proposal.slots.length === 0) return false;
  const now = Date.now();
  return proposal.slots.every((s) => s.endAt.getTime() <= now);
}

/**
 * "Manca 1 disponibilità alla conferma automatica": rispecchia esattamente la
 * condizione di auto-conferma di voteOnSlot() in call-proposal.service.ts —
 * consenso unanime sugli invitati. Vero quando, prima di un ulteriore voto,
 * manca la disponibilità di un solo invitato su questo slot.
 */
export function missingOneVoteForAutoConfirm(
  proposal: ProposalForStatus,
  slot: SlotForStatus,
): boolean {
  if (proposal.status !== "pending" || proposal.invitedUserIds.length === 0) return false;
  const missing = proposal.invitedUserIds.filter((uid) => !slot.voterUserIds.includes(uid));
  return missing.length === 1;
}

/**
 * Etichetta "N di M interessati disponibili" (M = invitati taggati sulla
 * proposta). Senza invitati taggati non c'è un M a cui riferirsi: si conta chi
 * ha comunque votato, o si segnala l'assenza di disponibilità interna.
 */
export function availabilityLabel(proposal: ProposalForStatus, slot: SlotForStatus): string {
  const invited = proposal.invitedUserIds;
  if (invited.length > 0) {
    const available = invited.filter((uid) => slot.voterUserIds.includes(uid)).length;
    return `${available} di ${invited.length} interessati disponibili`;
  }
  if (slot.voterUserIds.length > 0) {
    return `${slot.voterUserIds.length} disponibili`;
  }
  return "Nessuna disponibilità interna";
}

/**
 * Slot da evidenziare come primario per "Conferma orario": quello scelto dal
 * destinatario esterno se presente, altrimenti quello con più voti interni.
 * Semplice euristica di presentazione, non una regola di dominio.
 */
export function isHighlightedSlot(
  proposal: ProposalForStatus,
  slot: SlotForStatus,
  allSlots: SlotForStatus[],
): boolean {
  if (proposal.externalSelectedSlotIds.length > 0) {
    return proposal.externalSelectedSlotIds.includes(slot.id);
  }
  const maxVotes = Math.max(0, ...allSlots.map((s) => s.voterUserIds.length));
  return maxVotes > 0 && slot.voterUserIds.length === maxVotes;
}

/**
 * Sotto-riga della lista proposte, sotto il titolo: numero di orari
 * candidati + range di date per le proposte pending, giorno/ora vincente per
 * le confermate, testo fisso per le annullate.
 */
export function proposalListSubLabel(
  proposal: Pick<CallProposalWithSlots, "status">,
  slots: { startAt: Date; endAt: Date }[],
  confirmedSlot: { startAt: Date } | undefined,
): string {
  if (proposal.status === "cancelled") return "Annullata";

  if (proposal.status === "confirmed") {
    if (!confirmedSlot) return "Confermata";
    const day = formatRome(confirmedSlot.startAt, {
      weekday: "short",
      day: "2-digit",
      month: "long",
    });
    return `Confermata per ${day} · ${timeInRome(confirmedSlot.startAt)}`;
  }

  if (slots.length === 0) return "Nessun orario candidato";
  const sorted = sortedSlots(slots);
  const first = sorted[0].startAt;
  const last = sorted[sorted.length - 1].startAt;
  const sameDay = dayKeyInTz(first) === dayKeyInTz(last);
  const range = sameDay
    ? formatRome(first, { day: "numeric", month: "long" })
    : `${formatRome(first, { day: "numeric" })} – ${formatRome(last, { day: "numeric", month: "long" })}`;
  const count = slots.length;
  return `${count} ${count === 1 ? "orario candidato" : "orari candidati"} · ${range}`;
}
