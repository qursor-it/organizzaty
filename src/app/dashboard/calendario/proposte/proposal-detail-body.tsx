import { displayUserName } from "@/lib/user-name";
import Link from "next/link";
import { CalendarClock, Check, Clock, Mail, Users as UsersIcon, Zap } from "lucide-react";
import { formatRome, timeInRome } from "@/lib/datetime";
import { buildGoogleCalendarUrl } from "@/lib/google-calendar-link";
import type { CallProposalWithSlots, SlotWithVotes } from "@/modules/call-proposals/call-proposal.types";
import { cn } from "@/lib/utils";
import { EVENT_SOLID_CLASS, eventTone } from "../event-tone";
import {
  AddSlotsForm,
  CancelProposalButton,
  ConfirmSlotButton,
  GoogleCalendarButton,
  VoteSwitch,
} from "./proposal-actions";
import { ProposalAvatarStack } from "./proposal-avatar";
import { ProposalPublicLinkBox } from "./proposal-public-link";
import {
  availabilityLabel,
  isHighlightedSlot,
  missingOneVoteForAutoConfirm,
  sortedSlots, proposalExpired,
} from "./proposal-slot-status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SOFT_TONE_CLASS, TONE_DOT_CLASS, TONE_TEXT_CLASS } from "@/lib/status-badge";

const GIORNO_ORA: Intl.DateTimeFormatOptions = {
  weekday: "short",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
};

function capitalize(s: string): string {
  return s.length > 0 ? s[0].toUpperCase() + s.slice(1) : s;
}

/** "Lunedì 8 settembre" nel fuso Rome. */
function dayLabel(date: Date): string {
  return capitalize(formatRome(date, { weekday: "long", day: "numeric", month: "long" }));
}

/** "10:00 – 11:00" nel fuso Rome. */
function timeRangeLabel(startAt: Date, endAt: Date): string {
  return `${timeInRome(startAt)} – ${timeInRome(endAt)}`;
}

/** Card di un singolo orario candidato: data/ora, chi è disponibile, pillole
 * di stato (scelto dall'esterno / manca un voto alla conferma automatica) e,
 * se la proposta è pending, switch di voto + bottone conferma. */
function SlotCard({
  proposal,
  slot,
  allSlots,
  users,
  userNames,
  actorId,
  canManage,
  interactive,
  expired,
}: {
  proposal: CallProposalWithSlots;
  slot: SlotWithVotes;
  allSlots: SlotWithVotes[];
  users: { id: string; name: string }[];
  userNames: Record<string, string>;
  actorId: string;
  canManage: boolean;
  /** false per le proposte annullate: sola lettura, niente switch/conferma. */
  interactive: boolean;
  /** proposta pending ma con tutti gli orari ormai passati: switch disabilitato. */
  expired: boolean;
}) {
  const externalPicked = proposal.externalSelectedSlotIds.includes(slot.id);
  const autoConfirmHint = missingOneVoteForAutoConfirm(proposal, slot);
  const highlighted = isHighlightedSlot(proposal, slot, allSlots);

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-background p-3.5 shadow-xs">
      <span className={cn("h-9 w-[3px] shrink-0 self-stretch rounded-full", TONE_DOT_CLASS.warning)} />
      <div className="w-[150px] shrink-0">
        <div className="text-sm font-semibold">{dayLabel(slot.startAt)}</div>
        <div className="text-sm text-muted-foreground tabular-nums">
          {timeRangeLabel(slot.startAt, slot.endAt)}
        </div>
      </div>
      <div className="flex min-w-[160px] flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <ProposalAvatarStack userIds={slot.voterUserIds} users={users} names={userNames} size="sm" />
          <span className="text-xs text-muted-foreground">
            {availabilityLabel(proposal, slot)}
          </span>
        </div>
        {externalPicked || autoConfirmHint ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {externalPicked ? (
              <span className={cn("inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", SOFT_TONE_CLASS.info)}>
                <Check className="size-2.5" />
                Scelto dal destinatario esterno
              </span>
            ) : null}
            {autoConfirmHint ? (
              <span className={cn("inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", SOFT_TONE_CLASS.warning)}>
                <Zap className="size-2.5" />
                Manca 1 disponibilità alla conferma automatica
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {interactive ? (
        <div className="flex shrink-0 items-center gap-3">
          <VoteSwitch
            proposalId={proposal.id}
            slotId={slot.id}
            checked={slot.voterUserIds.includes(actorId)}
            disabled={expired}
          />
          {canManage ? (
            <ConfirmSlotButton
              proposalId={proposal.id}
              slotId={slot.id}
              variant={highlighted ? "default" : "outline"}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Riepilogo della call confermata: orario vincente, link all'evento e
 * scorciatoia Google Calendar. */
function ConfirmedCard({
  proposal,
  confirmedSlot,
}: {
  proposal: CallProposalWithSlots;
  confirmedSlot: SlotWithVotes | undefined;
}) {
  return (
    <div className="overflow-hidden rounded-lg border shadow-xs">
      <div className={cn("h-1", TONE_DOT_CLASS.success)} />
      <div className="space-y-3 p-4">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <CalendarClock className={cn("size-4 shrink-0", TONE_TEXT_CLASS.success)} />
          {confirmedSlot
            ? `Call confermata per ${dayLabel(confirmedSlot.startAt)} · ${timeRangeLabel(confirmedSlot.startAt, confirmedSlot.endAt)}`
            : "Call confermata"}
        </p>
        <div className="flex flex-wrap gap-3">
          {proposal.confirmedEventId ? (
            <Link
              href={`/dashboard/calendario?event=${proposal.confirmedEventId}`}
              className="text-sm underline underline-offset-4"
            >
              Vedi l&apos;evento nel calendario
            </Link>
          ) : null}
          {confirmedSlot ? (
            <GoogleCalendarButton
              url={buildGoogleCalendarUrl({
                title: proposal.title,
                description: proposal.description,
                startAt: confirmedSlot.startAt,
                endAt: confirmedSlot.endAt,
                allDay: false,
                detailsUrl: null,
              })}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Corpo del dettaglio di una proposta: banner scadenza/rifiuto, orari
 * candidati (o riepilogo se confermata) + pannello laterale dettagli/link
 * pubblico/annulla. Il titolo/badge/azioni di testata vivono in
 * `ProposalDetailHeader` (pagina `/proposte/[id]`): questo componente è solo
 * il contenuto sotto, per restare riusabile se in futuro serve altrove.
 */
export function ProposalDetailBody({
  proposal,
  clients,
  users,
  userNames,
  actorId,
  canManage,
}: {
  proposal: CallProposalWithSlots;
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  /** Nomi di creatore e invitati (membri attivi o no), da `resolveUserNames`. */
  userNames: Map<string, string>;
  actorId: string;
  canManage: boolean;
}) {
  const clientName = proposal.clientId
    ? (clients.find((c) => c.id === proposal.clientId)?.name ?? "—")
    : null;
  const isPending = proposal.status === "pending";
  const isCancelled = proposal.status === "cancelled";
  const isConfirmed = proposal.status === "confirmed";
  const confirmedSlot = proposal.slots.find((s) => s.id === proposal.confirmedSlotId);
  const slots = sortedSlots(proposal.slots);
  const expired = proposalExpired(proposal);
  const creatorName = proposal.createdById ? displayUserName(userNames.get(proposal.createdById)) : null;
  const namesRecord = Object.fromEntries(userNames);

  return (
    <div className="space-y-4">
      {expired ? (
        <Alert variant="warning">
          <AlertDescription>
            Proposta scaduta — tutti gli orari candidati sono passati. Aggiungi
            nuovi orari per riattivarla.
          </AlertDescription>
        </Alert>
      ) : null}

      {proposal.externalDeclinedAt && isPending ? (
        <Alert variant="warning">
          <AlertDescription>
            Il destinatario esterno ha indicato che nessuno degli orari proposti va
            bene, il {formatRome(proposal.externalDeclinedAt, GIORNO_ORA)}. Puoi
            aggiungere altri orari qui sotto: il link che gli hai mandato resta
            valido.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-5 lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-5 lg:space-y-0">
        <div className="min-w-0 space-y-2.5">
          {isConfirmed ? (
            <ConfirmedCard proposal={proposal} confirmedSlot={confirmedSlot} />
          ) : (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold tracking-tight">Orari candidati</h2>
                {isPending ? (
                  <span className="text-xs text-muted-foreground">
                    Quando tutti gli interessati sono disponibili, l&apos;orario si
                    conferma da solo.
                  </span>
                ) : null}
              </div>

              {isCancelled ? (
                <p className="text-sm text-muted-foreground">
                  Proposta annullata: gli orari qui sotto non sono più selezionabili.
                </p>
              ) : null}

              <div className={cn("space-y-2.5", expired && "opacity-70")}>
                {slots.map((slot) => (
                  <SlotCard
                    key={slot.id}
                    proposal={proposal}
                    slot={slot}
                    allSlots={proposal.slots}
                    users={users}
                    userNames={namesRecord}
                    actorId={actorId}
                    canManage={canManage}
                    interactive={isPending}
                    expired={expired}
                  />
                ))}
              </div>

              {canManage && isPending ? (
                <AddSlotsForm proposalId={proposal.id} currentSlotCount={proposal.slots.length} />
              ) : null}
            </>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border bg-background">
          <div className="space-y-2 border-b p-3.5">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Dettagli
            </p>
            {clientName ? (
              <p className="flex items-center gap-2 text-sm">
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    EVENT_SOLID_CLASS[eventTone(proposal.clientId)],
                  )}
                />
                {clientName}
              </p>
            ) : null}
            {proposal.invitedUserIds.length > 0 ? (
              <p className="flex items-center gap-2 text-sm">
                <UsersIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <ProposalAvatarStack userIds={proposal.invitedUserIds} users={users} names={namesRecord} size="xs" />
                <span className="min-w-0 truncate">
                  {proposal.invitedUserIds.map((uid) => displayUserName(userNames.get(uid))).join(", ")}
                </span>
              </p>
            ) : null}
            {proposal.externalGuestEmails.length > 0 ? (
              <p className="flex items-center gap-2 text-sm">
                <Mail className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">
                  {proposal.externalGuestEmails.join(", ")}
                </span>
              </p>
            ) : null}
            {creatorName ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Clock className="size-3.5 shrink-0" />
                Creata da {creatorName} ·{" "}
                {formatRome(proposal.createdAt, { day: "2-digit", month: "short" })}
              </p>
            ) : null}
          </div>

          {proposal.publicToken && isPending ? (
            <div className="space-y-2 border-b p-3.5">
              <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Link per il destinatario esterno
              </p>
              <ProposalPublicLinkBox token={proposal.publicToken} />
              <p className="text-xs text-muted-foreground">
                Il destinatario sceglie gli orari che gli vanno bene, senza login.
              </p>
            </div>
          ) : null}

          {canManage && isPending ? (
            <div className="p-3.5">
              <CancelProposalButton proposalId={proposal.id} className="w-full justify-center" />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
