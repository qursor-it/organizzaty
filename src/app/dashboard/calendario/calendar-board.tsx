"use client";

import { useReadOnly } from "@/components/read-only/read-only-context";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, type TouchEvent } from "react";
import { ChevronLeft, ChevronRight, Plus, PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { dayKeyInTz, formatRome, romeHourFloat, timeInRome } from "@/lib/datetime";
import type { CallProposalWithSlots } from "@/modules/call-proposals/call-proposal.types";
import {
  AgendaList,
  EVENT_BORDER_L_CLASS,
  PROPOSAL_CHIP_CLASS,
  WeekStrip,
  eventTitle,
  groupEventsByDay,
  isDimmed,
  toneOf,
  type DayOccurrence,
} from "./calendar-agenda";
import { EVENT_BLOCK_CLASS, EVENT_CHIP_CLASS } from "./event-tone";
import { EventDialog, type DialogMode, type EditableEvent } from "./event-dialog";
import {
  ActivityPill,
  activitiesByDay,
  useShowActivities,
  type CalendarActivity,
} from "./activity-pill";
import { EventQuickView } from "./event-quick-view";
import { ProposalVoteDialog } from "./proposte/proposal-vote-dialog";

export interface BoardEvent {
  id: string;
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  clientId: string | null;
  clientName: string | null;
  participantIds: string[];
  externalGuestEmails: string[];
  /** Creatore dell'evento/della proposta: mai smorzato da "solo i miei", anche
   * senza essere fra i partecipanti espliciti. */
  createdById?: string | null;
  /** true per un'occorrenza di uno slot candidato di una proposta pending (non un evento vero). */
  isProposal?: boolean;
  proposalId?: string;
  /** Solo proposte: numero totale di slot candidati della proposta (per il sottotitolo agenda). */
  proposalSlotsCount?: number;
}

export type BoardProposal = CallProposalWithSlots & { canManage: boolean };

export interface CalendarNav {
  prevHref: string;
  nextHref: string;
  /** Navigazione mobile: sempre di una settimana, qualunque sia la vista. */
  mobilePrevHref: string;
  mobileNextHref: string;
  todayHref: string;
  label: string;
  monthViewHref: string;
  weekViewHref: string;
  agendaViewHref: string;
}

type CalendarView = "month" | "week" | "agenda";

const WEEKDAYS = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
const WEEK_START_HOUR = 7;
const WEEK_END_HOUR = 22;
const ROW = 48; // px per ora

const VIEW_TABS: { value: CalendarView; label: string }[] = [
  { value: "month", label: "Mese" },
  { value: "week", label: "Settimana" },
  { value: "agenda", label: "Agenda" },
];

function monthCells(year: number, month: number): Date[] {
  const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const offset = (firstDow + 6) % 7;
  return Array.from(
    { length: 42 },
    (_, i) => new Date(Date.UTC(year, month, 1 - offset + i)),
  );
}

function weekDaysFrom(monday: Date): Date[] {
  return Array.from(
    { length: 7 },
    (_, i) => new Date(monday.getTime() + i * 86_400_000),
  );
}

interface PositionedEvent {
  event: BoardEvent;
  top: number;
  height: number;
  leftPct: number;
  widthPct: number;
}

/**
 * Posiziona gli eventi orari di un giorno: gli eventi che si sovrappongono
 * vengono divisi in colonne affiancate (stile Google Calendar). Le colonne sono
 * calcolate per gruppo di sovrapposizione, così non-sovrapposti restano pieni.
 * Esclude gli eventi tutto il giorno e quelli a orario che coprono più di un
 * giorno Rome: questi ultimi vanno nella fascia "tutto il giorno" sopra la
 * griglia oraria, come fa Google Calendar per gli eventi ≥24h.
 */
function layoutTimedEvents(dayEvents: BoardEvent[]): PositionedEvent[] {
  const clamp = (h: number) =>
    Math.max(WEEK_START_HOUR, Math.min(WEEK_END_HOUR, h));
  const items = dayEvents
    .filter((e) => !e.allDay && dayKeyInTz(e.startAt) === dayKeyInTz(e.endAt))
    .map((e) => {
      const start = romeHourFloat(e.startAt);
      return { e, start, end: Math.max(romeHourFloat(e.endAt), start + 0.25) };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const out: PositionedEvent[] = [];
  let group: typeof items = [];
  let groupEnd = -Infinity;

  const flush = () => {
    if (group.length === 0) return;
    const colEnds: number[] = []; // fine dell'ultimo evento per colonna
    const colOf: number[] = [];
    group.forEach((it, i) => {
      let col = colEnds.findIndex((end) => end <= it.start + 1e-9);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(it.end);
      } else {
        colEnds[col] = it.end;
      }
      colOf[i] = col;
    });
    const total = colEnds.length;
    group.forEach((it, i) => {
      out.push({
        event: it.e,
        top: (clamp(it.start) - WEEK_START_HOUR) * ROW,
        height: Math.max((clamp(it.end) - clamp(it.start)) * ROW, 22),
        leftPct: (colOf[i] / total) * 100,
        widthPct: (1 / total) * 100,
      });
    });
    group = [];
    groupEnd = -Infinity;
  };

  for (const it of items) {
    if (group.length > 0 && it.start >= groupEnd - 1e-9) flush();
    group.push(it);
    groupEnd = Math.max(groupEnd, it.end);
  }
  flush();
  return out;
}

/**
 * Prefisso mostrato prima del titolo in un chip del grid mese: sul giorno di
 * partenza l'orario reale (niente per un evento tutto il giorno, che porta
 * comunque il suffisso "(tutto il giorno)" dopo il titolo, invariato); sui
 * giorni di continuazione "↔" per segnalare che l'evento prosegue da un
 * giorno precedente, salvo l'ultimo giorno di un evento a orario che mostra
 * invece "→ HH:mm" (l'orario di fine).
 */
function monthChipPrefix(e: DayOccurrence): string | null {
  if (e.isStart) return e.allDay ? null : timeInRome(e.startAt);
  if (e.isEnd && !e.allDay) return `→ ${timeInRome(e.endAt)}`;
  return "↔";
}

/** "HH:mm" → ore con frazione. */
function hourOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h + m / 60;
}

/** Un'attività con orario dentro la griglia oraria della settimana; le altre vanno nella fascia in alto. */
function inWeekGrid(time: string | null): boolean {
  return time !== null && hourOf(time) >= WEEK_START_HOUR && hourOf(time) < WEEK_END_HOUR;
}

function toEditable(e: BoardEvent): EditableEvent {
  return {
    id: e.id,
    title: e.title,
    description: e.description,
    startAt: e.startAt,
    endAt: e.endAt,
    allDay: e.allDay,
    clientId: e.clientId,
    participantIds: e.participantIds,
    externalGuestEmails: e.externalGuestEmails,
  };
}

/**
 * Pulsante "Nuovo evento" autonomo per il page header: possiede il proprio
 * stato e la propria istanza di EventDialog (stesso pattern di
 * TaskCreateDialog), invece di dipendere dallo stato interno di CalendarBoard.
 * PageHeader è un server component e vive fuori da CalendarBoard, quindi
 * threadare lo stato del dialog fin lassù sarebbe più invasivo di una seconda
 * istanza indipendente: dopo il salvataggio `router.refresh()` (in
 * useFormAction) riallinea comunque la board.
 */
export function NewEventButton({
  clients,
  users,
}: {
  clients: { id: string; name: string }[];
  users: { id: string; name: string; googleCalendarEmail: string | null }[];
}) {
  const [open, setOpen] = useState(false);
  // Montato solo dal primo click (e mai più smontato, per non troncare
  // l'animazione di chiusura): EventDialog è pesante e il board ne monta già
  // una propria istanza — evitare di pagarne due all'hydration iniziale.
  const [mounted, setMounted] = useState(false);
  return (
    <>
      <Button
        type="button"
        writes
        onClick={() => {
          setMounted(true);
          setOpen(true);
        }}
      >
        <PlusCircle className="mr-2 size-4" />
        Nuovo evento
      </Button>
      {mounted ? (
        <EventDialog
          clients={clients}
          users={users}
          open={open}
          onOpenChange={setOpen}
          mode={{ kind: "create" }}
        />
      ) : null}
    </>
  );
}

export function CalendarBoard({
  view,
  events,
  proposals,
  year,
  month,
  weekStart,
  rangeFrom,
  rangeTo,
  clients,
  users,
  userNames,
  currentUserId,
  initialEvent = null,
  nav,
  focusKey,
  activities = [],
}: {
  view: CalendarView;
  events: BoardEvent[];
  proposals: BoardProposal[];
  year: number;
  month: number;
  weekStart: Date;
  /** Finestra mostrata (estremo destro escluso): ritaglia le occorrenze delle proposte. */
  rangeFrom: Date;
  rangeTo: Date;
  clients: { id: string; name: string }[];
  users: { id: string; name: string; googleCalendarEmail: string | null }[];
  /** Nomi dei partecipanti degli eventi mostrati (membri attivi o no). */
  userNames?: Record<string, string>;
  currentUserId: string;
  /** Evento da aprire subito (deep-link `?event=<id>`, es. da una notifica Discord). */
  initialEvent?: EditableEvent | null;
  nav: CalendarNav;
  /** Giorno a fuoco (parametro `date` o oggi): giorno selezionato nella striscia mobile. */
  focusKey: string;
  /** Le attività dell'utente con data nel periodo (sezione Attività): solo sue. */
  activities?: CalendarActivity[];
}) {
  // Lazy init: apre subito il modal se la pagina è arrivata con un deep-link.
  const [dialog, setDialog] = useState<DialogMode | null>(() =>
    initialEvent ? { kind: "edit", event: initialEvent } : null,
  );
  const handleDialogChange = useCallback((open: boolean) => {
    if (!open) setDialog(null);
  }, []);
  const [voteProposalId, setVoteProposalId] = useState<string | null>(null);
  const voteProposal = proposals.find((p) => p.id === voteProposalId) ?? null;
  const [onlyMine, setOnlyMine] = useState(false);
  const [showActivities, setShowActivities] = useShowActivities();
  const activitiesMap = activitiesByDay(showActivities ? activities : []);
  const agendaActivities = new Map(
    [...activitiesMap].map(([k, list]) => [
      k,
      list.map((a) => <ActivityPill key={a.id} activity={a} className="py-1.5 text-sm" />),
    ]),
  );
  // Quick-view: evento cliccato + elemento di ancoraggio del popover desktop.
  const [quickView, setQuickView] = useState<{
    event: BoardEvent;
    anchorEl: HTMLElement;
  } | null>(null);

  const todayKey = dayKeyInTz(new Date());
  const clientNameById = new Map(clients.map((c) => [c.id, c.name]));

  // Le proposte pending compaiono come occorrenze fantasma, una per slot
  // candidato, mescolate agli eventi veri in tutte le viste. Le proposte
  // arrivano intere (servono complete al modal di voto), quindi qui si tengono
  // solo gli slot che cadono nel periodo mostrato: altrimenti un orario
  // candidato di un altro mese comparirebbe fra gli "eventi del periodo".
  const fromMs = rangeFrom.getTime();
  const toMs = rangeTo.getTime();
  const proposalOccurrences: BoardEvent[] = proposals.flatMap((p) =>
    p.slots
      .filter((s) => s.startAt.getTime() >= fromMs && s.startAt.getTime() < toMs)
      .map((s) => ({
        id: `${p.id}:${s.id}`,
        title: p.title,
        description: p.description,
        startAt: s.startAt,
        endAt: s.endAt,
        allDay: false,
        clientId: p.clientId,
        clientName: p.clientId ? (clientNameById.get(p.clientId) ?? null) : null,
        participantIds: p.invitedUserIds,
        externalGuestEmails: p.externalGuestEmails,
        createdById: p.createdById,
        isProposal: true,
        proposalId: p.id,
        proposalSlotsCount: p.slots.length,
      })),
  );
  const allItems = [...events, ...proposalOccurrences];
  // "Solo i miei": filtra invece di smorzare. Fuori da questa modalità gli
  // eventi restano tutti visibili, solo in trasparenza se non coinvolgono
  // l'utente (isDimmed), quindi nessun elemento risulta mai smorzato quando
  // il filtro è attivo (sono già stati esclusi dalla lista).
  const visibleItems = onlyMine
    ? allItems.filter((e) => !isDimmed(e, currentUserId))
    : allItems;

  // Giorni in ordine cronologico e, dentro ogni giorno, per orario.
  const dayGroups = groupEventsByDay(visibleItems);
  const byDayMap = new Map(dayGroups);

  const { readOnly, reason: readOnlyReason } = useReadOnly();
  // Sola lettura: le celle e il pulsante non aprono la creazione.
  const openCreate = (start?: string) => {
    if (!readOnly) setDialog({ kind: "create", start });
  };
  /**
   * Unico varco di apertura di un evento/proposta, da chip mese, blocco
   * settimana e card agenda: le proposte aprono il dialog di voto, gli eventi
   * veri il quick-view (popover ancorato all'elemento cliccato su desktop,
   * bottom sheet su mobile) da cui si passa al form completo con "Apri
   * modifica".
   */
  const handleEventClick = useCallback((event: BoardEvent, anchorEl: HTMLElement) => {
    if (event.isProposal && event.proposalId) {
      setVoteProposalId(event.proposalId);
    } else {
      setQuickView({ event, anchorEl });
    }
  }, []);

  const hours = Array.from(
    { length: WEEK_END_HOUR - WEEK_START_HOUR },
    (_, i) => WEEK_START_HOUR + i,
  );
  const weekDays = weekDaysFrom(weekStart);
  const hrefForDate = (dayKey: string) => `?view=${view}&date=${dayKey}`;

  const router = useRouter();
  // Swipe orizzontale sull'header mobile: punto di partenza del tocco salvato
  // per calcolare lo spostamento in onTouchEnd.
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  /** Memorizza il punto di partenza del tocco per stimare lo swipe. */
  const handleTouchStart = (e: TouchEvent) => {
    touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  /**
   * Naviga di una settimana solo se lo spostamento è orizzontale e supera la
   * soglia di 48px: così i tap sui giorni (Link) e lo scroll verticale non
   * vengono intercettati. Nessun preventDefault: i click dei giorni passano.
   */
  const handleTouchEnd = (e: TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      router.push(dx < 0 ? nav.mobileNextHref : nav.mobilePrevHref);
    }
  };

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
        {/* Toolbar desktop: navigazione + filtro + switch vista */}
        <div className="hidden flex-wrap items-center justify-between gap-3 border-b px-4 py-3 md:flex">
          <div className="flex items-center gap-1">
            <Button asChild variant="outline" size="icon" className="size-8">
              <Link href={nav.prevHref} aria-label="Precedente">
                <ChevronLeft className="size-4" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={nav.todayHref}>Oggi</Link>
            </Button>
            <Button asChild variant="outline" size="icon" className="size-8">
              <Link href={nav.nextHref} aria-label="Successivo">
                <ChevronRight className="size-4" />
              </Link>
            </Button>
            <span className="ml-2.5 text-base font-semibold tracking-tight">{nav.label}</span>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Switch
                checked={onlyMine}
                onCheckedChange={setOnlyMine}
                aria-label="Mostra solo i miei eventi"
              />
              Solo i miei
            </label>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Switch
                checked={showActivities}
                onCheckedChange={setShowActivities}
                aria-label="Mostra le mie attività"
              />
              Le mie attività
            </label>
            <div className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-[3px]">
              {VIEW_TABS.map((tab) => {
                const href =
                  tab.value === "month"
                    ? nav.monthViewHref
                    : tab.value === "week"
                      ? nav.weekViewHref
                      : nav.agendaViewHref;
                return (
                  <Link
                    key={tab.value}
                    href={href}
                    className={cn(
                      "rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap transition-all",
                      view === tab.value
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tab.label}
                  </Link>
                );
              })}
            </div>
          </div>
        </div>

        {/* Header + striscia settimana mobile (sempre visibile, indipendente dalla vista). */}
        <div
          className="space-y-1 border-b px-4 py-3 md:hidden"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-lg font-semibold tracking-tight">{nav.label}</span>
            <div className="flex items-center gap-1">
              <Button asChild variant="outline" size="icon" className="size-8">
                <Link href={nav.mobilePrevHref} aria-label="Precedente">
                  <ChevronLeft className="size-4" />
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href={nav.todayHref}>Oggi</Link>
              </Button>
              <Button asChild variant="outline" size="icon" className="size-8">
                <Link href={nav.mobileNextHref} aria-label="Successivo">
                  <ChevronRight className="size-4" />
                </Link>
              </Button>
            </div>
          </div>
          <WeekStrip
            weekDays={weekDays}
            todayKey={todayKey}
            focusKey={focusKey}
            itemsByDay={byDayMap}
            hrefForDate={hrefForDate}
          />
        </div>

        {/* Vista MESE (desktop) */}
        {view === "month" ? (
          <div className="hidden md:block">
            <div className="grid grid-cols-7 border-b text-center text-xs font-medium text-muted-foreground">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-2">
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {monthCells(year, month).map((cell, i) => {
                const k = dayKeyInTz(cell);
                const dayEvents = byDayMap.get(k) ?? [];
                const inMonth = cell.getUTCMonth() === month;
                const isToday = k === todayKey;
                const isWeekend = i % 7 === 5 || i % 7 === 6;
                return (
                  <div
                    key={i}
                    onClick={() => openCreate(`${k}T09:00`)}
                    className={cn(
                      "min-h-27 cursor-pointer border-b border-r p-1.5 transition-colors hover:bg-accent/50",
                      i % 7 === 0 ? "border-l" : "",
                      !inMonth ? "bg-muted/30" : isWeekend ? "bg-muted/20" : "",
                    )}
                  >
                    <div
                      className={cn(
                        "mb-1 flex size-6 items-center justify-center rounded-full text-xs",
                        isToday
                          ? "bg-primary font-semibold text-primary-foreground"
                          : inMonth
                            ? "text-foreground"
                            : "text-muted-foreground/60",
                      )}
                    >
                      {cell.getUTCDate()}
                    </div>
                    <div className="space-y-1">
                      {(activitiesMap.get(k) ?? []).map((a) => (
                        <ActivityPill key={a.id} activity={a} />
                      ))}
                      {dayEvents.slice(0, 3).map((e) => {
                        const prefix = monthChipPrefix(e);
                        return (
                          <button
                            key={e.id}
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              handleEventClick(e, ev.currentTarget);
                            }}
                            className={cn(
                              "block w-full truncate rounded-sm px-1.5 py-0.5 text-left text-xs leading-tight",
                              e.isProposal ? PROPOSAL_CHIP_CLASS : EVENT_CHIP_CLASS[toneOf(e)],
                              isDimmed(e, currentUserId) ? "opacity-40" : "",
                            )}
                          >
                            {prefix ? (
                              <span className="mr-1 font-normal tabular-nums opacity-75">
                                {prefix}
                              </span>
                            ) : null}
                            {eventTitle(e)}
                            {e.allDay ? " (tutto il giorno)" : ""}
                            {e.clientName ? ` · ${e.clientName}` : ""}
                          </button>
                        );
                      })}
                      {dayEvents.length > 3 ? (
                        <div className="px-1 text-xs text-muted-foreground">
                          +{dayEvents.length - 3} altri
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Vista SETTIMANA (desktop) con fasce orarie */}
        {view === "week" ? (
          <div className="hidden overflow-x-auto md:block">
            <div className="min-w-[640px]">
              <div
                className="grid border-b"
                style={{ gridTemplateColumns: `48px repeat(7, minmax(0, 1fr))` }}
              >
                <div />
                {weekDays.map((d) => {
                  const isToday = dayKeyInTz(d) === todayKey;
                  return (
                    <div
                      key={d.toISOString()}
                      className="border-l py-2 text-center text-xs"
                    >
                      <div className="text-muted-foreground">
                        {formatRome(d, { weekday: "short" })}
                      </div>
                      <div
                        className={cn(
                          "mx-auto flex size-6 items-center justify-center rounded-full",
                          isToday ? "bg-primary font-semibold text-primary-foreground" : "",
                        )}
                      >
                        {formatRome(d, { day: "2-digit" })}
                      </div>
                    </div>
                  );
                })}
              </div>
              {/* Fascia eventi "tutto il giorno" */}
              <div
                className="grid border-b bg-muted/20"
                style={{ gridTemplateColumns: `48px repeat(7, minmax(0, 1fr))` }}
              >
                {/* pb-3.5: l'etichetta "7:00" della griglia sotto sale di 8px
                    (-translate-y-2) e toccherebbe la seconda riga. */}
                <div className="flex items-center justify-end pt-1.5 pb-3.5 pr-1 text-right text-xs leading-tight text-muted-foreground">
                  tutto<br />il giorno
                </div>
                {weekDays.map((d) => {
                  const k = dayKeyInTz(d);
                  // Fascia "tutto il giorno": eventi allDay più gli eventi a
                  // orario che durano più di un giorno Rome (stile Google
                  // Calendar, che sposta nella stessa fascia gli eventi ≥24h
                  // anche se non sono "allDay" in senso stretto) — vedi anche
                  // l'esclusione corrispondente in layoutTimedEvents.
                  const dayBand = visibleItems.filter((e) => {
                    if (e.isProposal) return false;
                    const startKey = dayKeyInTz(e.startAt);
                    const endKey = dayKeyInTz(e.endAt);
                    if (!(e.allDay || endKey > startKey)) return false;
                    return startKey <= k && k <= endKey;
                  });
                  return (
                    <div
                      key={d.toISOString()}
                      onClick={() => openCreate(`${k}T09:00`)}
                      className="min-h-9 cursor-pointer space-y-1 border-l p-1 transition-colors hover:bg-accent/50"
                    >
                      {(activitiesMap.get(k) ?? [])
                        .filter((a) => !inWeekGrid(a.time))
                        .map((a) => (
                          <ActivityPill key={a.id} activity={a} />
                        ))}
                      {dayBand.map((e) => {
                        const startKey = dayKeyInTz(e.startAt);
                        const endKey = dayKeyInTz(e.endAt);
                        // Giorno intermedio (né partenza né arrivo): aggiunge
                        // "(fino a dom 6)" per ricordare quando finisce senza
                        // dover risalire al primo giorno; il chip resta a una
                        // riga (truncate) se non ci sta.
                        const isMiddleDay = k !== startKey && k !== endKey;
                        const label = isMiddleDay
                          ? `${eventTitle(e)} (fino a ${formatRome(e.endAt, { weekday: "short", day: "numeric" })})`
                          : eventTitle(e);
                        return (
                          <button
                            key={e.id}
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              handleEventClick(e, ev.currentTarget);
                            }}
                            className={cn(
                              "block w-full truncate rounded-sm px-1 py-0.5 text-left text-xs leading-tight",
                              EVENT_CHIP_CLASS[toneOf(e)],
                              isDimmed(e, currentUserId) ? "opacity-40" : "",
                            )}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
              <div
                className="grid"
                style={{ gridTemplateColumns: `48px repeat(7, minmax(0, 1fr))` }}
              >
                <div className="relative">
                  {hours.map((h) => (
                    <div
                      key={h}
                      style={{ height: ROW }}
                      className="-translate-y-2 pr-1 text-right text-xs text-muted-foreground"
                    >
                      {h}:00
                    </div>
                  ))}
                </div>
                {weekDays.map((d) => {
                  const dayEvents = byDayMap.get(dayKeyInTz(d)) ?? [];
                  return (
                    <div key={d.toISOString()} className="relative border-l">
                      {hours.map((h) => (
                        <div
                          key={h}
                          onClick={() =>
                            openCreate(`${dayKeyInTz(d)}T${String(h).padStart(2, "0")}:00`)
                          }
                          style={{ height: ROW }}
                          className="cursor-pointer border-b transition-colors hover:bg-accent/50"
                        />
                      ))}
                      {(activitiesMap.get(dayKeyInTz(d)) ?? [])
                        .filter((a) => inWeekGrid(a.time))
                        .map((a) => (
                          <ActivityPill
                            key={a.id}
                            activity={a}
                            className="absolute right-0.5 left-0.5 z-[1]"
                            // Stessa scala dei blocchi evento: ROW px per ora da WEEK_START_HOUR.
                            style={{ top: (hourOf(a.time!) - WEEK_START_HOUR) * ROW }}
                          />
                        ))}
                      {layoutTimedEvents(dayEvents).map(
                        ({ event: e, top, height, leftPct, widthPct }) => (
                          <button
                            key={e.id}
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              handleEventClick(e, ev.currentTarget);
                            }}
                            style={{
                              top,
                              height,
                              left: `${leftPct}%`,
                              width: `calc(${widthPct}% - 2px)`,
                            }}
                            className={cn(
                              "absolute overflow-hidden rounded-sm px-1 py-0.5 text-left text-xs leading-tight ring-1 ring-background",
                              e.isProposal
                                ? PROPOSAL_CHIP_CLASS
                                : cn(
                                    "border-l-2",
                                    EVENT_BLOCK_CLASS[toneOf(e)],
                                    EVENT_BORDER_L_CLASS[toneOf(e)],
                                  ),
                              isDimmed(e, currentUserId) ? "opacity-40" : "",
                            )}
                          >
                            <div className="font-medium">{timeInRome(e.startAt)}</div>
                            <div className="truncate">{eventTitle(e)}</div>
                          </button>
                        ),
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {/* Vista AGENDA (desktop): lista raggruppata per giorno */}
        {view === "agenda" ? (
          <div className="hidden p-4 md:block">
            <AgendaList
              groups={dayGroups}
              todayKey={todayKey}
              currentUserId={currentUserId}
              onEventClick={handleEventClick}
              activities={agendaActivities}
            />
          </div>
        ) : null}

        {/* Agenda mobile: unica vista su telefono, indipendente dal parametro view. */}
        <div className="p-4 md:hidden">
          <AgendaList
            groups={dayGroups}
            todayKey={todayKey}
            currentUserId={currentUserId}
            onEventClick={handleEventClick}
            activities={agendaActivities}
          />
        </div>
      </div>

      {/* FAB mobile: crea un nuovo evento senza data precompilata. */}
      <button
        type="button"
        onClick={() => openCreate()}
        aria-label="Nuovo evento"
        disabled={readOnly}
        title={readOnly ? readOnlyReason : undefined}
        className="fixed right-4 bottom-5 z-10 flex size-13 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg md:hidden"
      >
        <Plus className="size-6" />
      </button>

      <EventQuickView
        event={quickView?.event ?? null}
        anchorEl={quickView?.anchorEl ?? null}
        open={quickView !== null}
        onOpenChange={(o) => {
          if (!o) setQuickView(null);
        }}
        onEdit={(e) => setDialog({ kind: "edit", event: toEditable(e) })}
        users={users}
        userNames={userNames}
        canManage
      />

      <EventDialog
        clients={clients}
        users={users}
        userNames={userNames}
        open={dialog !== null}
        onOpenChange={handleDialogChange}
        mode={dialog ?? { kind: "create" }}
      />

      <ProposalVoteDialog
        proposal={voteProposal}
        clients={clients}
        users={users}
        userNames={userNames}
        actorId={currentUserId}
        canManage={voteProposal?.canManage ?? false}
        open={voteProposal !== null}
        onOpenChange={(o) => {
          if (!o) setVoteProposalId(null);
        }}
      />
    </div>
  );
}
