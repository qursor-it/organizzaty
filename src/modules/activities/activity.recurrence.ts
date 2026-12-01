import { addDaysToKey } from "@/lib/datetime";

/**
 * Ricorrenza di un'attività, in una stringa compatta salvata in
 * `Activity.recurrence`: "day:N", "week:N", "month:N", "year:N" (ogni N
 * giorni/settimane/mesi/anni) oppure "weekdays" (dal lunedì al venerdì).
 * Funzioni pure, usate dal service, dal parser dell'inserimento rapido e
 * dalla UI.
 */

export const RECURRENCE_RE = /^(?:(day|week|month|year):([1-9]\d{0,2})|weekdays)$/;

type Unit = "day" | "week" | "month" | "year";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Mesi aggiunti a una chiave-giorno; il 31 diventa l'ultimo giorno del mese se serve. */
function addMonthsToKey(key: string, months: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
}

function step(key: string, unit: Unit, n: number): string {
  if (unit === "day") return addDaysToKey(key, n);
  if (unit === "week") return addDaysToKey(key, 7 * n);
  return addMonthsToKey(key, unit === "month" ? n : 12 * n);
}

const isWeekend = (key: string) => [0, 6].includes(new Date(`${key}T12:00:00Z`).getUTCDay());

/**
 * Prossima data della serie dopo `dueKey`, mai nel passato: la prima
 * occorrenza successiva sia alla scadenza sia a oggi. Così completare in
 * ritardo un'attività quotidiana la porta a domani, e completarne una in
 * anticipo salta alla data dopo quella prevista. I passi partono sempre da
 * `dueKey` (k volte l'intervallo), quindi la serie resta allineata.
 */
export function nextDueKey(rule: string, dueKey: string, todayKey: string): string {
  const m = RECURRENCE_RE.exec(rule);
  if (!m) throw new Error(`Ricorrenza non valida: ${rule}`);
  const floor = dueKey > todayKey ? dueKey : todayKey;
  if (!m[1]) {
    let k = addDaysToKey(floor, 1);
    while (isWeekend(k)) k = addDaysToKey(k, 1);
    return k;
  }
  const unit = m[1] as Unit;
  const n = Number(m[2]);
  for (let i = 1; ; i++) {
    const k = step(dueKey, unit, n * i);
    if (k > floor) return k;
  }
}

const UNIT_LABEL: Record<Unit, [string, string]> = {
  day: ["giorno", "giorni"],
  week: ["settimana", "settimane"],
  month: ["mese", "mesi"],
  year: ["anno", "anni"],
};

/** "Ogni giorno", "Ogni 2 settimane", "Giorni feriali". */
export function recurrenceLabel(rule: string): string {
  const m = RECURRENCE_RE.exec(rule);
  if (!m) return rule;
  if (!m[1]) return "Giorni feriali";
  const n = Number(m[2]);
  const [one, many] = UNIT_LABEL[m[1] as Unit];
  return n === 1 ? `Ogni ${one}` : `Ogni ${n} ${many}`;
}

/** Scelte rapide della UI (il parser e i tool accettano qualunque N). */
export const RECURRENCE_PRESETS = ["day:1", "weekdays", "week:1", "week:2", "month:1", "year:1"] as const;
