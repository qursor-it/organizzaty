"use client";

import Link from "next/link";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatRome, timeInRome } from "@/lib/datetime";
import { StatusBadge, SOFT_TONE_CLASS, TONE_DOT_CLASS } from "@/lib/status-badge";
import type { CallProposalWithSlots, SlotWithVotes } from "@/modules/call-proposals/call-proposal.types";
import { VoteSwitch } from "./proposal-actions";
import { ProposalAvatarStack } from "./proposal-avatar";
import { availabilityLabel, missingOneVoteForAutoConfirm, sortedSlots, proposalExpired } from "./proposal-slot-status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

function capitalize(s: string): string {
  return s.length > 0 ? s[0].toUpperCase() + s.slice(1) : s;
}

function dayLabel(date: Date): string {
  return capitalize(formatRome(date, { weekday: "long", day: "numeric", month: "long" }));
}

function timeRangeLabel(startAt: Date, endAt: Date): string {
  return `${timeInRome(startAt)} – ${timeInRome(endAt)}`;
}

/** Riga compatta di un orario candidato: data/ora + pillole di stato a
 * sinistra, switch verticale "Disponibile" a destra. Stessa logica di
 * pillola (scelto dall'esterno / manca un voto) del dettaglio a pagina
 * intera, via proposal-slot-status, solo etichette più corte per lo spazio
 * ridotto del foglio/dialog di voto. */
function CompactSlotRow({
  proposal,
  slot,
  users,
  userNames,
  actorId,
  disabled,
}: {
  proposal: CallProposalWithSlots;
  slot: SlotWithVotes;
  users: { id: string; name: string }[];
  userNames?: Record<string, string>;
  actorId: string;
  disabled: boolean;
}) {
  const externalPicked = proposal.externalSelectedSlotIds.includes(slot.id);
  const autoConfirmHint = missingOneVoteForAutoConfirm(proposal, slot);

  return (
    <div className="flex items-center gap-3 rounded-lg border p-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{dayLabel(slot.startAt)}</div>
        <div className="text-xs text-muted-foreground tabular-nums">
          {timeRangeLabel(slot.startAt, slot.endAt)}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {availabilityLabel(proposal, slot)}
        </p>
        {slot.voterUserIds.length > 0 || externalPicked || autoConfirmHint ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <ProposalAvatarStack userIds={slot.voterUserIds} users={users} names={userNames} size="xs" />
            {externalPicked ? (
              <span className={cn("rounded-full px-1.5 py-0.5 text-xs font-medium", SOFT_TONE_CLASS.info)}>
                Scelto dall&apos;esterno
              </span>
            ) : null}
            {autoConfirmHint ? (
              <span className={cn("rounded-full px-1.5 py-0.5 text-xs font-medium", SOFT_TONE_CLASS.warning)}>
                Manca 1 alla conferma
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <VoteSwitch
        proposalId={proposal.id}
        slotId={slot.id}
        checked={slot.voterUserIds.includes(actorId)}
        disabled={disabled}
        layout="column"
      />
    </div>
  );
}

/** Corpo condiviso mobile/desktop: banner scadenza (se pending e scaduta) +
 * elenco compatto degli orari con switch di voto. */
function VoteBody({
  proposal,
  users,
  userNames,
  actorId,
}: {
  proposal: CallProposalWithSlots;
  users: { id: string; name: string }[];
  userNames?: Record<string, string>;
  actorId: string;
}) {
  const isPending = proposal.status === "pending";
  const expired = proposalExpired(proposal);
  const slots = sortedSlots(proposal.slots);

  return (
    <div className="space-y-3">
      {expired ? (
        <Alert variant="warning">
          <AlertDescription>
            Proposta scaduta: aggiungi nuovi orari dalla pagina della proposta per
            riattivarla.
          </AlertDescription>
        </Alert>
      ) : null}
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Indica quando sei disponibile
      </p>
      <div className="space-y-2">
        {slots.map((slot) => (
          <CompactSlotRow
            key={slot.id}
            proposal={proposal}
            slot={slot}
            users={users}
            userNames={userNames}
            actorId={actorId}
            disabled={!isPending || expired}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Modal di voto rapido, raggiungibile dalle occorrenze fantasma sul
 * calendario: bottom sheet su mobile, dialog compatto su desktop — stesso
 * corpo (VoteBody) nei due casi, cambia solo il guscio. `proposal` è
 * derivato dal chiamante ogni render dall'elenco corrente (non uno
 * snapshot), così una revalidation dopo un voto si riflette mentre il modal
 * è aperto. Il dettaglio completo (side panel, aggiungi orari, annulla)
 * resta sulla pagina `/proposte/[id]`, raggiungibile da "Apri pagina proposta".
 */
export function ProposalVoteDialog({
  proposal,
  clients,
  users,
  userNames,
  actorId,
  canManage,
  open,
  onOpenChange,
}: {
  proposal: CallProposalWithSlots | null;
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  userNames?: Record<string, string>;
  actorId: string;
  canManage: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  // Il foglio/dialog di voto è volutamente solo-voto (niente conferma/annulla,
  // rimandati alla pagina di dettaglio): `canManage` resta nella firma solo
  // per compatibilità col chiamante (calendar-board.tsx), qui non serve.
  void canManage;

  const clientName = proposal?.clientId
    ? (clients.find((c) => c.id === proposal.clientId)?.name ?? null)
    : null;
  const subline = [clientName, proposal?.externalGuestEmails.join(", ") || null]
    .filter(Boolean)
    .join(" · ");
  const detailHref = proposal ? `/dashboard/calendario/proposte/${proposal.id}` : "#";

  const footer = proposal ? (
    <Button asChild variant="outline" className="w-full" onClick={() => onOpenChange(false)}>
      <Link href={detailHref}>Apri pagina proposta</Link>
    </Button>
  ) : null;

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent
          className="flex max-h-[92dvh] flex-col gap-0 p-0"
          topAccent={<div className={cn("h-1 shrink-0", TONE_DOT_CLASS.warning)} />}
        >
          {proposal ? (
            <>
              <div className="shrink-0 px-5 pt-3">
                <DrawerTitle className="flex flex-wrap items-center gap-2 text-lg font-semibold tracking-tight">
                  {proposal.title}
                  <StatusBadge kind="callProposal" value={proposal.status} />
                </DrawerTitle>
                {subline ? (
                  <p className="mt-0.5 text-sm text-muted-foreground">{subline}</p>
                ) : null}
              </div>
              <DrawerDescription className="sr-only">
                Indica gli orari in cui sei disponibile per questa proposta di call.
              </DrawerDescription>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3.5 pb-1.5">
                <VoteBody proposal={proposal} users={users} userNames={userNames} actorId={actorId} />
              </div>
              <div
                className="shrink-0 border-t px-5 pt-3.5"
                style={{ paddingBottom: "calc(14px + env(safe-area-inset-bottom, 8px))" }}
              >
                {footer}
              </div>
            </>
          ) : null}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-4rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-md">
        {proposal ? (
          <>
            <div className="shrink-0 px-6 pt-5">
              <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-semibold tracking-tight">
                {proposal.title}
                <StatusBadge kind="callProposal" value={proposal.status} />
              </DialogTitle>
              {subline ? (
                <p className="mt-0.5 text-sm text-muted-foreground">{subline}</p>
              ) : null}
            </div>
            <DialogDescription className="sr-only">
              Indica gli orari in cui sei disponibile per questa proposta di call.
            </DialogDescription>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
              <VoteBody proposal={proposal} users={users} userNames={userNames} actorId={actorId} />
            </div>
            <div className="shrink-0 border-t px-6 py-3.5">{footer}</div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
