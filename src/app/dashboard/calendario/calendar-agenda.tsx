"use client";

import Link from "next/link";
import { addDaysToKey, dayKeyInTz, formatRome, timeInRome } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import type { Tone } from "@/lib/status-badge";
import { EVENT_SOLID_CLASS, eventTone } from "./event-tone";
import type { BoardEvent } from "./calendar-board";
import { SOFT_TONE_CLASS } from "@/lib/status-badge";

/**
 * Logica e componenti condivisi fra la vista Agenda (desktop) e la sezione
 * mobile del calendario: raggruppamento per giorno, tono colore, righe
 * "striscia settimana" e card evento. Isolati in questo file per tenere
 * calendar-board.tsx concentrato su griglia mese/settimana + stato.
 */

/** Colore di un evento: le proposte sono sempre ambra ("warning"), gli eventi
 * veri derivano il tono dal cliente. Unica fonte per chip, blocchi, pallini e
 * barre agenda. */
export function toneOf(e: Pick<BoardEvent, "isProposal" | "clientId">): Tone {
  return e.isProposal ? "warning" : eventTone(e.clientId);
}

/** Bordo sinistro a tinta piena (i blocchi della vista settimana usano
 * EVENT_BLOCK_CLASS per lo sfondo ma non includono già un bordo colorato). */
export const EVENT_BORDER_L_CLASS: Record<Tone, string> = {
  neutral: "border-l-slate-500",
  muted: "border-l-slate-400",
  info: "border-l-blue-500",
  success: "border-l-emerald-500",
  warning: "border-l-amber-500",
  danger: "border-l-rose-500",
  accent: "border-l-violet-500",
  orange: "border-l-orange-500",
};

/** Stile tratteggiato riservato alle proposte di call (chip mese, blocchi settimana). */
export const PROPOSAL_CHIP_CLASS =
  "border border-dashed border-amber-500/40 border-l-2 border-l-amber-500 bg-transparent text-muted-foreground";

/** Titolo mostrato in UI: le proposte sono prefissate "Proposta: ". */
export function eventTitle(e: Pick<BoardEvent, "isProposal" | "title">): string {
  return e.isProposal ? `Proposta: ${e.title}` : e.title;
}

function pluralize(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** Sottotitolo delle card agenda: cliente + partecipanti (evento) o slot proposti (proposta),
 * più "Giorno N di M" quando l'occorrenza fa parte di un evento multi-giorno (su ogni giorno,
 * compreso il primo, così l'estensione è chiara fin da subito). */
function eventSubtitle(e: DayOccurrence): string {
  const dayInfo = e.totalDays > 1 ? `Giorno ${e.dayIndex + 1} di ${e.totalDays}` : null;
  if (e.isProposal) {
    const n = e.proposalSlotsCount ?? 0;
    return [e.clientName, pluralize(n, "slot proposto", "slot proposti"), dayInfo]
      .filter(Boolean)
      .join(" · ");
  }
  const count = e.participantIds.length + e.externalGuestEmails.length;
  return [e.clientName, count > 0 ? pluralize(count, "partecipante", "partecipanti") : null, dayInfo]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Un evento con interessati specifici appare in trasparenza a chi non è
 * coinvolto: né tra i partecipanti né il creatore. Un evento senza
 * partecipanti espliciti è aperto a tutti e non si smorza mai.
 */
export function isDimmed(e: BoardEvent, currentUserId: string): boolean {
  if (e.participantIds.length === 0) return false;
  if (e.createdById && e.createdById === currentUserId) return false;
  return !e.participantIds.includes(currentUserId);
}

/**
 * Un'occorrenza giornaliera di un evento: un evento multi-giorno produce una
 * occorrenza per ciascun giorno Rome coperto (vedi `groupEventsByDay`), tutte
 * con lo stesso `id`/dati dell'evento originale più i metadati di posizione.
 * Un evento di un solo giorno (comprese tutte le proposte, che non
 * attraversano mai una mezzanotte) produce un'unica occorrenza con
 * `isStart`/`isEnd` entrambi `true` e `totalDays: 1`.
 */
export interface DayOccurrence extends BoardEvent {
  /** true sul giorno di partenza dell'evento (quello di `startAt`). */
  isStart: boolean;
  /** true sul giorno di arrivo dell'evento (quello di `endAt`); resta
   * `false` su ogni occorrenza se l'espansione è stata troncata da
   * MAX_SPAN_DAYS (l'evento non "finisce" mai, in UI, per dati corrotti). */
  isEnd: boolean;
  /** indice 0-based del giorno corrente entro la durata dell'evento. */
  dayIndex: number;
  /** numero di occorrenze generate per l'evento (1 per un evento di un solo giorno). */
  totalDays: number;
}

/** Limite difensivo ai giorni espansi per singolo evento: protegge la UI da
 * dati corrotti (es. un `endAt` a distanza di anni da `startAt`) senza
 * generare centinaia di occorrenze. */
const MAX_SPAN_DAYS = 60;

/** Espande un evento in una occorrenza per ciascun giorno Rome coperto da
 * `startAt` a `endAt` inclusi (troncato a MAX_SPAN_DAYS). */
function expandEvent(e: BoardEvent): { dayKey: string; occurrence: DayOccurrence }[] {
  const startKey = dayKeyInTz(e.startAt);
  const endKey = dayKeyInTz(e.endAt);
  if (endKey <= startKey) {
    // Un solo giorno: comprende ogni proposta e, in difesa, il caso di
    // endAt <= startAt (dati incoerenti) — nessuna espansione.
    return [
      {
        dayKey: startKey,
        occurrence: { ...e, isStart: true, isEnd: true, dayIndex: 0, totalDays: 1 },
      },
    ];
  }
  const keys: string[] = [startKey];
  while (keys[keys.length - 1] < endKey && keys.length < MAX_SPAN_DAYS) {
    keys.push(addDaysToKey(keys[keys.length - 1], 1));
  }
  const totalDays = keys.length;
  return keys.map((dayKey, dayIndex) => ({
    dayKey,
    occurrence: {
      ...e,
      isStart: dayIndex === 0,
      isEnd: dayKey === endKey,
      dayIndex,
      totalDays,
    },
  }));
}

/**
 * Ordina le occorrenze di uno stesso giorno: prima quelle "a fascia" (eventi
 * tutto il giorno, e i giorni di continuazione di un evento multi-giorno —
 * su quei giorni l'evento non ha un orario di inizio proprio del giorno),
 * per orario di inizio dell'evento originale; poi quelle con un orario
 * proprio del giorno (evento di un solo giorno, o primo giorno di un evento
 * multi-giorno), per orario di inizio.
 */
function compareOccurrences(a: DayOccurrence, b: DayOccurrence): number {
  const bandA = a.allDay || !a.isStart;
  const bandB = b.allDay || !b.isStart;
  if (bandA !== bandB) return bandA ? -1 : 1;
  return a.startAt.getTime() - b.startAt.getTime();
}

/**
 * Raggruppa gli eventi per giorno (chiave Rome "YYYY-MM-DD"): un evento che
 * copre più giorni compare in ogni giorno coperto, non solo in quello di
 * partenza — ogni occorrenza porta i metadati `isStart`/`isEnd`/`dayIndex`/
 * `totalDays` così la UI (calendar-board.tsx) può distinguere il giorno di
 * partenza dai giorni di continuazione. Le proposte non attraversano mai un
 * giorno, quindi restano invariate (una sola occorrenza).
 *
 * Ordine: i giorni sono cronologici; l'ordine dentro ogni giorno è descritto
 * da `compareOccurrences`. Estratta come funzione pura per essere testabile
 * senza montare componenti.
 */
export function groupEventsByDay(events: BoardEvent[]): [string, DayOccurrence[]][] {
  const byDay = new Map<string, DayOccurrence[]>();
  for (const e of events) {
    for (const { dayKey, occurrence } of expandEvent(e)) {
      const arr = byDay.get(dayKey);
      if (arr) arr.push(occurrence);
      else byDay.set(dayKey, [occurrence]);
    }
  }
  const days = [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [, dayEvents] of days) dayEvents.sort(compareOccurrences);
  return days;
}

function AgendaEventCard({
  event,
  dimmed,
  onClick,
}: {
  event: DayOccurrence;
  dimmed: boolean;
  onClick: (event: BoardEvent, anchorEl: HTMLElement) => void;
}) {
  const tone = toneOf(event);
  // Giorno di continuazione (non di partenza) di un evento multi-giorno: non
  // ha un orario di inizio proprio del giorno, quindi la colonna orario
  // mostra "→" (giorno intermedio) o "Fino alle HH:mm" (ultimo giorno).
  const continuation = event.totalDays > 1 && !event.isStart;
  return (
    <button
      type="button"
      onClick={(ev) => onClick(event, ev.currentTarget)}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg border bg-background p-3 text-left shadow-xs transition-colors hover:bg-accent/50",
        event.isProposal ? "border-dashed" : "",
        dimmed ? "opacity-50" : "",
      )}
    >
      <span
        className={cn("h-10 w-1 shrink-0 self-stretch rounded-full", EVENT_SOLID_CLASS[tone])}
      />
      <span className="w-12 shrink-0 text-sm tabular-nums text-muted-foreground">
        {event.allDay ? (
          <span className="text-xs leading-tight">Tutto il giorno</span>
        ) : continuation ? (
          event.isEnd ? (
            <span className="text-xs leading-tight">Fino alle {timeInRome(event.endAt)}</span>
          ) : (
            <span className="block text-center font-semibold text-foreground">→</span>
          )
        ) : (
          <>
            <span className="block font-semibold text-foreground">
              {timeInRome(event.startAt)}
            </span>
            {timeInRome(event.endAt)}
          </>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-sm font-medium",
            event.isProposal ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {eventTitle(event)}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {eventSubtitle(event)}
        </span>
      </span>
      {event.isProposal ? (
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", SOFT_TONE_CLASS.warning)}>
          Da votare
        </span>
      ) : null}
    </button>
  );
}

/** Lista eventi raggruppati per giorno: vista Agenda (desktop) e sezione mobile. */
export function AgendaList({
  groups,
  todayKey,
  currentUserId,
  onEventClick,
  emptyMessage = "Nessun evento in questo periodo.",
  className,
  activities,
}: {
  groups: [string, DayOccurrence[]][];
  /** Attività dell'utente per giorno, già rese dal board: in cima a ogni giorno (anche senza eventi). */
  activities?: Map<string, React.ReactNode>;
  todayKey: string;
  currentUserId: string;
  onEventClick: (event: BoardEvent, anchorEl: HTMLElement) => void;
  emptyMessage?: string;
  className?: string;
}) {
  const eventsByDay = new Map(groups);
  const dayKeys = [...new Set([...eventsByDay.keys(), ...(activities?.keys() ?? [])])].sort();
  if (dayKeys.length === 0) {
    return <p className={cn("text-sm text-muted-foreground", className)}>{emptyMessage}</p>;
  }
  return (
    <div className={cn("space-y-5", className)}>
      {dayKeys.map((dayKey) => (
        <div key={dayKey} className="space-y-2">
          <div className="flex items-baseline gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {formatRome(new Date(`${dayKey}T12:00:00Z`), { weekday: "long", day: "2-digit", month: "long" })}
            {dayKey === todayKey ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal normal-case tracking-normal text-foreground">
                Oggi
              </span>
            ) : null}
          </div>
          <div className="space-y-2">
            {activities?.get(dayKey)}
            {(eventsByDay.get(dayKey) ?? []).map((e) => (
              <AgendaEventCard
                key={e.id}
                event={e}
                dimmed={isDimmed(e, currentUserId)}
                onClick={onEventClick}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const WEEKDAY_INITIALS = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];

/** Striscia settimanale mobile: 7 giorni con numero, evidenza oggi/selezionato e pallini eventi. */
export function WeekStrip({
  weekDays,
  todayKey,
  focusKey,
  itemsByDay,
  hrefForDate,
}: {
  weekDays: Date[];
  todayKey: string;
  focusKey: string;
  itemsByDay: Map<string, DayOccurrence[]>;
  hrefForDate: (dayKey: string) => string;
}) {
  return (
    <div className="grid grid-cols-7 gap-1 pt-2">
      {weekDays.map((d, i) => {
        const k = dayKeyInTz(d);
        const highlighted = k === todayKey || k === focusKey;
        const dots = (itemsByDay.get(k) ?? []).slice(0, 3);
        return (
          <Link
            key={k}
            href={hrefForDate(k)}
            className="flex flex-col items-center gap-1 rounded-md py-1 text-center"
          >
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {WEEKDAY_INITIALS[i]}
            </span>
            <span
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-base font-medium",
                highlighted ? "bg-primary font-semibold text-primary-foreground" : "text-foreground",
              )}
            >
              {d.getUTCDate()}
            </span>
            <span className="flex h-1 items-center gap-[3px]">
              {dots.map((e) => (
                <span key={e.id} className={cn("size-1 rounded-full", EVENT_SOLID_CLASS[toneOf(e)])} />
              ))}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
