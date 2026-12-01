import { addDaysToKey, dayKeyInTz, formatRome, timeInRome } from "@/lib/datetime";
import type { ActivityItem, AgendaDay, AgendaEvent } from "@/modules/activities/activity.types";

export type AgendaRow =
  | { kind: "event"; event: AgendaEvent }
  | { kind: "activity"; activity: ActivityItem };

/** Priorità → etichetta p1…p4 e colore del cerchio (stile Todoist). */
export const PRIORITY_META = {
  urgent: { label: "P1", ring: "border-red-500 bg-red-500/10", text: "text-red-600" },
  high: { label: "P2", ring: "border-orange-500 bg-orange-500/10", text: "text-orange-600" },
  medium: { label: "P3", ring: "border-blue-500 bg-blue-500/10", text: "text-blue-600" },
  low: { label: "P4", ring: "border-muted-foreground/50", text: "text-muted-foreground" },
} as const;

export const PRIORITIES = ["urgent", "high", "medium", "low"] as const;

/**
 * Ordine delle righe di un giorno: prima gli eventi di tutto il giorno, poi
 * eventi e attività con orario in ordine di ora, in fondo le attività senza
 * orario nell'ordine manuale. Un evento iniziato il giorno prima sta in cima.
 */
export function dayRows(day: AgendaDay): AgendaRow[] {
  const timed: Array<{ at: string; row: AgendaRow }> = [];
  const top: AgendaRow[] = [];
  for (const event of day.events) {
    if (event.allDay || dayKeyInTz(event.startAt) < day.key) top.push({ kind: "event", event });
    else timed.push({ at: timeInRome(event.startAt), row: { kind: "event", event } });
  }
  for (const activity of day.activities) {
    if (activity.time) timed.push({ at: activity.time, row: { kind: "activity", activity } });
  }
  timed.sort((a, b) => a.at.localeCompare(b.at));
  const untimed = day.activities.filter((a) => !a.time).map((activity) => ({ kind: "activity", activity }) as AgendaRow);
  return [...top, ...timed.map((t) => t.row), ...untimed];
}

/** "Ven 6 nov" da una chiave-giorno. */
export function dayLabel(key: string): string {
  const s = formatRome(new Date(`${key}T12:00:00Z`), { weekday: "short", day: "numeric", month: "short" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Etichetta relativa per oggi/domani/ieri, altrimenti "Ven 6 nov". */
export function relativeDayLabel(key: string, todayKey: string): string {
  if (key === todayKey) return "Oggi";
  if (key === addDaysToKey(todayKey, 1)) return "Domani";
  if (key === addDaysToKey(todayKey, -1)) return "Ieri";
  return dayLabel(key);
}

/** Orario di un evento nella riga: "Tutto il giorno" o "15:00–16:00". */
export function eventTimeLabel(e: AgendaEvent): string {
  return e.allDay ? "Tutto il giorno" : `${timeInRome(e.startAt)}–${timeInRome(e.endAt)}`;
}

export const REMINDER_PRESETS = [
  { value: "at", label: "All'ora dell'attività", minutes: 0, timed: true },
  { value: "15m", label: "15 minuti prima", minutes: 15, timed: true },
  { value: "1h", label: "1 ora prima", minutes: 60, timed: true },
  { value: "1d", label: "Il giorno prima", minutes: 24 * 60, timed: true },
  { value: "day9", label: "Il giorno stesso alle 9:00", minutes: -9 * 60, timed: false },
  { value: "prev9", label: "Il giorno prima alle 9:00", minutes: 15 * 60, timed: false },
] as const;

/**
 * Promemoria (ora di parete "YYYY-MM-DDTHH:mm") da una scelta rapida, rispetto
 * alla scadenza: le opzioni con orario partono dall'ora, quelle senza dalla
 * mezzanotte del giorno. Aritmetica sull'ora di parete trattata come UTC: il
 * fuso non conta, conta solo spostare lancette.
 */
export function reminderFromPreset(preset: string, dueDate: string, dueTime: string): string | null {
  const p = REMINDER_PRESETS.find((r) => r.value === preset);
  if (!p || !dueDate) return null;
  const base = new Date(`${dueDate}T${p.timed && dueTime ? dueTime : "00:00"}:00Z`);
  return new Date(base.getTime() - p.minutes * 60_000).toISOString().slice(0, 16);
}
