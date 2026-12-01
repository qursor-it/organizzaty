"use client";

import { displayUserName } from "@/lib/user-name";
import {
  Building2,
  Calendar as CalendarIcon,
  Clock,
  MessageSquare,
  Trash2,
  Users as UsersIcon,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useReadOnly } from "@/components/read-only/read-only-context";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatRome, timeInRome } from "@/lib/datetime";
import { initials, userColor } from "@/lib/user-color";
import { cn } from "@/lib/utils";
import { ConfirmDeleteButton } from "../_components/confirm-delete-button";
import { deleteEventAction } from "./actions";
import type { BoardEvent } from "./calendar-board";
import { EVENT_SOLID_CLASS, eventTone } from "./event-tone";
import { googleCalendarUrl } from "./google-calendar";

export interface EventQuickViewProps {
  /** Solo eventi reali, mai proposte. */
  event: BoardEvent | null;
  /** Elemento cliccato (chip/card) per ancorare il popover desktop. */
  anchorEl: HTMLElement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Il board apre il modale di modifica. */
  onEdit: (event: BoardEvent) => void;
  /** Stessi utenti passati a EventDialog. */
  users: { id: string; name: string | null }[];
  /** Nomi di tutti i partecipanti (membri attivi o no), da `resolveUserNames`. */
  userNames?: Record<string, string>;
  canManage: boolean;
}

/** Quante mini-avatar mostrare prima di collassare il resto in "+N". */
const MAX_AVATARS = 2;

function capitalize(s: string): string {
  return s.length > 0 ? s[0].toUpperCase() + s.slice(1) : s;
}

/** { giorno: "Venerdì 4 settembre", orario: "10:00 – 11:00" | "Tutto il giorno" }. */
function dateTimeParts(event: BoardEvent): { day: string; time: string } {
  const day = capitalize(
    formatRome(event.startAt, { weekday: "long", day: "numeric", month: "long" }),
  );
  const time = event.allDay
    ? "Tutto il giorno"
    : `${timeInRome(event.startAt)} – ${timeInRome(event.endAt)}`;
  return { day, time };
}

interface Participant {
  key: string;
  label: string;
  initial: string;
  color: string;
}

/** Interessati interni (risolti via `users`, per nome) + esterni (email pure, iniziale "?"). */
function participantsOf(
  event: BoardEvent,
  users: { id: string; name: string | null }[],
  userNames: Record<string, string>,
): Participant[] {
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  const internal: Participant[] = event.participantIds.map((id) => {
    const name = userNames[id] ?? nameById.get(id) ?? null;
    const shown = displayUserName(name);
    return {
      key: id,
      label: shown,
      initial: name ? initials(name) : "?",
      color: userColor(id),
    };
  });
  const external: Participant[] = event.externalGuestEmails.map((email) => ({
    key: email,
    label: email,
    initial: "?",
    color: userColor(email),
  }));
  return [...internal, ...external];
}

/** Bottone icona 28x28 per le azioni nell'header (X, cestino). */
function HeaderIconButton({
  label,
  onClick,
  className,
  iconClassName,
  writes = false,
  children,
}: {
  label: string;
  onClick?: () => void;
  className?: string;
  iconClassName?: string;
  /** Scrive (Elimina): in sola lettura si spegne con la ragione. */
  writes?: boolean;
  children: React.ReactNode;
}) {
  const { readOnly, reason } = useReadOnly();
  const locked = readOnly && writes;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={locked ? reason : label}
      {...(locked ? { disabled: true, "aria-disabled": true, "data-read-only": "true" } : {})}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
        className,
      )}
    >
      <span className={cn("[&_svg]:size-3.5", iconClassName)}>{children}</span>
    </button>
  );
}

/** Corpo condiviso desktop/mobile: orario, cliente, partecipanti, descrizione. */
function QuickViewRows({
  event,
  participants,
  size,
}: {
  event: BoardEvent;
  participants: Participant[];
  size: "sm" | "md";
}) {
  const { day, time } = dateTimeParts(event);
  const visible = participants.slice(0, MAX_AVATARS);
  const overflowCount = participants.length - visible.length;
  const overflowColor =
    overflowCount > 0 ? participants[MAX_AVATARS]!.color : undefined;
  const iconSize = size === "sm" ? "size-3.5" : "size-[15px]";
  const textSize = size === "sm" ? "text-sm" : "text-sm";
  const avatarSize = size === "sm" ? "size-[22px] text-micro" : "size-6 text-micro";
  const labelSize = size === "sm" ? "text-xs" : "text-sm";

  return (
    <>
      <div className={cn("flex items-center gap-2.5", textSize)}>
        <Clock className={cn("shrink-0 text-muted-foreground", iconSize)} />
        <span>
          {day} · <span className="font-semibold">{time}</span>
        </span>
      </div>

      {event.clientId ? (
        <div className={cn("flex items-center gap-2.5", textSize)}>
          <Building2 className={cn("shrink-0 text-muted-foreground", iconSize)} />
          <span>{event.clientName ?? "Cliente"}</span>
        </div>
      ) : null}

      {participants.length > 0 ? (
        <div className={cn("flex items-center gap-2.5", textSize)}>
          <UsersIcon className={cn("shrink-0 text-muted-foreground", iconSize)} />
          <div className="flex min-w-0 items-center">
            <div className="flex items-center">
              {visible.map((p) => (
                <span
                  key={p.key}
                  title={p.label}
                  className={cn(
                    "-mr-1.5 flex shrink-0 items-center justify-center rounded-full border-[1.5px] border-background font-semibold text-white",
                    avatarSize,
                  )}
                  style={{ backgroundColor: p.color }}
                >
                  {p.initial}
                </span>
              ))}
              {overflowCount > 0 ? (
                <span
                  className={cn(
                    "-mr-1.5 flex shrink-0 items-center justify-center rounded-full border-[1.5px] border-background font-semibold text-white",
                    avatarSize,
                  )}
                  style={{ backgroundColor: overflowColor }}
                >
                  +{overflowCount}
                </span>
              ) : null}
            </div>
            <span className={cn("ml-3 truncate text-muted-foreground", labelSize)}>
              {participants.map((p) => p.label).join(", ")}
            </span>
          </div>
        </div>
      ) : null}

      {event.description ? (
        <div className={cn("flex items-start gap-2.5", textSize)}>
          <MessageSquare className={cn("mt-0.5 shrink-0 text-muted-foreground", iconSize)} />
          <span className="line-clamp-3 text-muted-foreground">{event.description}</span>
        </div>
      ) : null}
    </>
  );
}

/**
 * Quick-view di un evento: popover ancorato al chip/card cliccato su desktop,
 * bottom sheet su mobile. Sola lettura + scorciatoie (modifica, export Google
 * Calendar, elimina) — il form completo resta in EventDialog, aperto da qui
 * tramite `onEdit`.
 */
export function EventQuickView({
  event,
  anchorEl,
  open,
  onOpenChange,
  onEdit,
  users,
  userNames = {},
  canManage,
}: EventQuickViewProps) {
  const isMobile = useIsMobile();

  if (!event) return null;

  const tone = eventTone(event.clientId);
  const accentClass = EVENT_SOLID_CLASS[tone];
  const participants = participantsOf(event, users, userNames);

  function openEdit() {
    onEdit(event!);
    onOpenChange(false);
  }

  /** Google Calendar: solo gli invitati esterni hanno un'email nota qui
   * (il quick-view riceve solo id/nome degli interessati interni, non la
   * loro googleCalendarEmail — la risoluzione completa resta nel form di
   * modifica, che ha la lista utenti estesa). */
  function openGoogleCalendar() {
    const detailsUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}/dashboard/calendario?event=${event!.id}`
        : null;
    const url = googleCalendarUrl({
      title: event!.title,
      description: event!.description,
      startAt: event!.startAt,
      endAt: event!.endAt,
      allDay: event!.allDay,
      guests: event!.externalGuestEmails,
      detailsUrl,
    });
    window.open(url, "_blank", "noopener,noreferrer");
  }

  const deleteButton = (trigger: React.ReactNode) => (
    <ConfirmDeleteButton
      id={event.id}
      action={deleteEventAction}
      title={`Eliminare «${event.title}»?`}
      description="L'evento verrà eliminato dal calendario. Se ha partecipanti o è sincronizzato con Google Calendar, verranno notificati/rimossi di conseguenza."
      success="Evento eliminato"
      onSuccess={() => onOpenChange(false)}
      trigger={trigger}
    />
  );

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent
          className="flex max-h-[88dvh] flex-col gap-0 p-0"
          topAccent={<div className={cn("h-1 shrink-0", accentClass)} />}
        >
          <div className="shrink-0 px-5 pt-3">
            <DrawerTitle className="text-lg font-semibold tracking-tight">
              {event.title}
            </DrawerTitle>
          </div>
          <DrawerDescription className="sr-only">
            Dettaglio rapido dell&apos;evento, con azioni per modificarlo o eliminarlo.
          </DrawerDescription>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pt-3.5 pb-1.5">
            <QuickViewRows event={event} participants={participants} size="md" />
          </div>

          <div
            className="flex shrink-0 flex-col gap-2 border-t px-5 pt-3.5"
            style={{ paddingBottom: "calc(14px + env(safe-area-inset-bottom, 8px))" }}
          >
            <Button type="button" writes className="h-11 w-full text-base" onClick={openEdit}>
              Apri modifica
            </Button>
            <div className="flex gap-2">
              <Button
                type="button"
                writes
                variant="outline"
                className="h-10 flex-1"
                onClick={openGoogleCalendar}
              >
                <CalendarIcon className="size-3.5" />
                Google Calendar
              </Button>
              {canManage
                ? deleteButton(
                    <Button
                      type="button"
                      writes
                      variant="outline"
                      className="h-10 flex-1 text-destructive hover:text-destructive"
                    >
                      Elimina
                    </Button>,
                  )
                : null}
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  if (!anchorEl) return null;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor virtualRef={{ current: anchorEl }} />
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        collisionPadding={16}
        className="w-[340px] rounded-lg p-0 overflow-hidden"
      >
        <div className={cn("h-1", accentClass)} />

        <div className="flex items-start justify-between gap-2 px-4 pt-3.5">
          <h3 className="text-base font-semibold tracking-tight">{event.title}</h3>
          <div className="flex items-center gap-0.5">
            {canManage
              ? deleteButton(
                  <HeaderIconButton label="Elimina evento" writes className="hover:text-destructive">
                    <Trash2 className="size-3.5" />
                  </HeaderIconButton>,
                )
              : null}
            <HeaderIconButton label="Chiudi" onClick={() => onOpenChange(false)}>
              <X className="size-3.5" />
            </HeaderIconButton>
          </div>
        </div>

        <div className="flex flex-col gap-[9px] px-4 pt-2.5 pb-3.5">
          <QuickViewRows event={event} participants={participants} size="sm" />
        </div>

        <div className="flex gap-2 border-t px-4 py-2.5">
          <Button type="button" writes size="sm" className="h-8 flex-1 text-sm" onClick={openEdit}>
            Apri modifica
          </Button>
          <Button
            type="button"
            writes
            variant="outline"
            size="sm"
            className="h-8 flex-1 text-sm"
            onClick={openGoogleCalendar}
          >
            <CalendarIcon className="size-3.5" />
            Google Calendar
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
