import { dayKeyInTz } from "@/lib/datetime";
import type { Tone } from "@/lib/status-badge";

/**
 * Dove sta una data di scadenza rispetto a oggi, a giorni di calendario in
 * fuso Roma (come le scadenze dei task): fine di un progetto, validità di un
 * preventivo, scadenza di una fattura.
 */
export type Deadline =
  | { kind: "none" }
  | { kind: "closed" }
  | { kind: "overdue"; days: number }
  | { kind: "today" }
  | { kind: "upcoming"; days: number; soon: boolean };

/** Entro quanti giorni una scadenza merita l'avviso ambra. */
export const DEADLINE_SOON_DAYS = 7;

/** Giorni di calendario tra due chiavi-giorno "YYYY-MM-DD". */
function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(toKey) - Date.parse(fromKey)) / 86_400_000);
}

/**
 * `closed`: l'entità è in uno stato in cui la data non è più un avviso
 * (progetto concluso, preventivo accettato, fattura pagata).
 */
export function deadlineOf(
  date: Date | string | null,
  closed: boolean,
  now: Date = new Date(),
): Deadline {
  if (!date) return { kind: "none" };
  if (closed) return { kind: "closed" };
  const days = daysBetween(dayKeyInTz(now), dayKeyInTz(new Date(date)));
  if (days < 0) return { kind: "overdue", days: -days };
  if (days === 0) return { kind: "today" };
  return { kind: "upcoming", days, soon: days <= DEADLINE_SOON_DAYS };
}

/** «1 giorno», «3 giorni». */
export function giorni(n: number): string {
  return `${n} ${n === 1 ? "giorno" : "giorni"}`;
}

/** Il testo cambia per entità («scaduto», «scaduta»), la regola del tono no. */
export interface DeadlineCopy {
  overdue: (days: number) => string;
  today: string;
  upcoming: (days: number) => string;
}

/**
 * Tono ed etichetta della pastiglia di scadenza: rossa se passata, ambra se
 * oggi o entro una settimana, neutra più avanti. Nessuna pastiglia senza data
 * o a entità chiusa.
 */
export function deadlineChip(
  deadline: Deadline,
  copy: DeadlineCopy,
): { tone: Tone; label: string } | null {
  switch (deadline.kind) {
    case "none":
    case "closed":
      return null;
    case "overdue":
      return { tone: "danger", label: copy.overdue(deadline.days) };
    case "today":
      return { tone: "warning", label: copy.today };
    case "upcoming":
      return {
        tone: deadline.soon ? "warning" : "neutral",
        label: copy.upcoming(deadline.days),
      };
  }
}
