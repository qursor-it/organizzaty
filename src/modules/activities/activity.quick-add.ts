import { addDaysToKey } from "@/lib/datetime";

/**
 * Inserimento rapido stile Todoist, in italiano: dal testo libero estrae data,
 * ora, priorità (p1–p4) e codice task (`HUB-12`). Funzione pura, gira sul
 * client per evidenziare mentre si scrive; il server riceve i campi già
 * separati e li rivalida con Zod.
 *
 * Date e orari si tolgono dal titolo; il codice task resta (è parte della frase).
 */

export type QuickAddPriority = "urgent" | "high" | "medium" | "low";
export type QuickAddKind = "date" | "time" | "priority" | "task" | "recurrence";

export interface QuickAddMatch {
  kind: QuickAddKind;
  start: number;
  end: number;
}

export interface QuickAddResult {
  title: string;
  /** "YYYY-MM-DD" (giorno Europe/Rome) o null. Con un orario e senza data vale oggi. */
  dueDate: string | null;
  /** "HH:mm" o null (= tutto il giorno). */
  time: string | null;
  priority: QuickAddPriority | null;
  taskCode: string | null;
  /** Regola di `activity.recurrence.ts` ("day:1", "weekdays"…) o null. */
  recurrence: string | null;
  matches: QuickAddMatch[];
}

const PRIORITIES: Record<string, QuickAddPriority> = { "1": "urgent", "2": "high", "3": "medium", "4": "low" };

const MONTHS: Record<string, number> = {
  gen: 1, gennaio: 1, feb: 2, febbraio: 2, mar: 3, marzo: 3, apr: 4, aprile: 4,
  mag: 5, maggio: 5, giu: 6, giugno: 6, lug: 7, luglio: 7, ago: 8, agosto: 8,
  set: 9, sett: 9, settembre: 9, ott: 10, ottobre: 10, nov: 11, novembre: 11, dic: 12, dicembre: 12,
};

// getUTCDay(): 0 = domenica.
const WEEKDAYS: Record<string, number> = {
  domenica: 0, lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, sabato: 6,
};

// Lettere accentate incluse nei confini di parola (\b di JS conosce solo ASCII).
const L = "a-zà-ù";
const B = `(?<![${L}0-9])`;
const E = `(?![${L}0-9])`;

const WEEKDAY_WORDS = "lunedi|lunedì|martedi|martedì|mercoledi|mercoledì|giovedi|giovedì|venerdi|venerdì|sabato|domenica";
const RE_PRIORITY = new RegExp(`${B}p([1-4])${E}`, "i");
const RE_TASK = /(?<![A-Za-z0-9-])([A-Z][A-Z0-9]*-\d+)(?![A-Za-z0-9-])/;
const RE_RELATIVE = new RegExp(`${B}(oggi|domani|dopodomani)${E}`, "i");
const RE_IN_DAYS = new RegExp(`${B}(?:tra|fra) (\\d{1,3}|un|una) (giorn[oi]|settiman[ae])${E}`, "i");
const RE_WEEKDAY = new RegExp(`${B}(${WEEKDAY_WORDS})${E}`, "i");
const RE_NUMERIC = new RegExp(`${B}(?:il )?(\\d{1,2})/(\\d{1,2})(?:/(\\d{2}|\\d{4}))?${E}`, "i");
const RE_NAMED = new RegExp(`${B}(?:il )?(\\d{1,2}) (${Object.keys(MONTHS).join("|")})(?: (\\d{4}))?${E}`, "i");
const RE_REC_WEEKDAYS = new RegExp(`${B}(?:ogni giorno feriale|nei giorni feriali|giorni feriali)${E}`, "i");
const RE_REC_WEEKDAY = new RegExp(`${B}ogni (${WEEKDAY_WORDS})${E}`, "i");
const RE_REC_EVERY = new RegExp(`${B}ogni (?:(\\d{1,3}) )?(giorn[oi]|settiman[ae]|mes[ei]|ann[oi])${E}`, "i");
const REC_UNIT: Record<string, string> = { g: "day", s: "week", m: "month", a: "year" };
const RE_TIME = new RegExp(`${B}(?:(?:alle|ore|h) ?(\\d{1,2})(?:[:.](\\d{2}))?|(\\d{1,2}):(\\d{2}))${E}`, "i");

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Chiave "YYYY-MM-DD" se la data esiste davvero (niente 31/02). */
function validKey(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** Giorno/mese senza anno: quest'anno, o il prossimo se è già passato. */
function dayMonthKey(todayKey: string, d: number, m: number, rawYear?: string): string | null {
  if (rawYear) {
    const y = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
    return validKey(y, m, d);
  }
  const y = Number(todayKey.slice(0, 4));
  const key = validKey(y, m, d);
  if (!key) return null;
  return key < todayKey ? validKey(y + 1, m, d) : key;
}

function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

type DateHit = { index: number; length: number; key: string };

/** Il prossimo `target` (0 = domenica), oggi compreso se `includeToday`. */
function nextWeekday(todayKey: string, target: number, includeToday: boolean): string {
  const today = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
  const diff = (target - today + 7) % 7;
  return addDaysToKey(todayKey, diff === 0 && !includeToday ? 7 : diff);
}

type RecurrenceHit = { index: number; length: number; rule: string; startKey: string };

/** "ogni …": regola e primo giorno della serie (oggi, o il giorno della settimana indicato). */
function findRecurrence(text: string, todayKey: string): RecurrenceHit | null {
  const weekdays = RE_REC_WEEKDAYS.exec(text);
  if (weekdays) {
    const day = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
    const startKey = day === 0 || day === 6 ? nextWeekday(todayKey, 1, false) : todayKey;
    return { index: weekdays.index, length: weekdays[0].length, rule: "weekdays", startKey };
  }
  const wd = RE_REC_WEEKDAY.exec(text);
  if (wd) {
    const target = WEEKDAYS[stripAccents(wd[1].toLowerCase())];
    return { index: wd.index, length: wd[0].length, rule: "week:1", startKey: nextWeekday(todayKey, target, true) };
  }
  const every = RE_REC_EVERY.exec(text);
  if (every) {
    const n = every[1] ? Number(every[1]) : 1;
    if (n < 1) return null;
    const unit = REC_UNIT[every[2][0].toLowerCase()];
    return { index: every.index, length: every[0].length, rule: `${unit}:${n}`, startKey: todayKey };
  }
  return null;
}

function findDate(text: string, todayKey: string): DateHit | null {
  const hits: DateHit[] = [];
  const push = (m: RegExpExecArray | null, key: string | null) => {
    if (m && key) hits.push({ index: m.index, length: m[0].length, key });
  };

  const rel = RE_RELATIVE.exec(text);
  if (rel) {
    const offset = { oggi: 0, domani: 1, dopodomani: 2 }[rel[1].toLowerCase() as "oggi"];
    push(rel, addDaysToKey(todayKey, offset));
  }
  const inDays = RE_IN_DAYS.exec(text);
  if (inDays) {
    const n = /^\d+$/.test(inDays[1]) ? Number(inDays[1]) : 1;
    push(inDays, addDaysToKey(todayKey, inDays[2].toLowerCase().startsWith("settiman") ? n * 7 : n));
  }
  const wd = RE_WEEKDAY.exec(text);
  if (wd) {
    const target = WEEKDAYS[stripAccents(wd[1].toLowerCase())];
    // Sempre nel futuro: "venerdì" detto di venerdì è il prossimo.
    push(wd, nextWeekday(todayKey, target, false));
  }
  const num = RE_NUMERIC.exec(text);
  if (num) push(num, dayMonthKey(todayKey, Number(num[1]), Number(num[2]), num[3]));
  const named = RE_NAMED.exec(text);
  if (named) push(named, dayMonthKey(todayKey, Number(named[1]), MONTHS[named[2].toLowerCase()], named[3]));

  // Vince la prima nel testo; a parità, la più lunga ("12 nov" batte niente).
  hits.sort((a, b) => a.index - b.index || b.length - a.length);
  return hits[0] ?? null;
}

export function parseQuickAdd(text: string, todayKey: string): QuickAddResult {
  const matches: QuickAddMatch[] = [];
  const cut: Array<[number, number]> = [];

  // La ricorrenza si legge per prima e si maschera (stessa lunghezza), così
  // "ogni lunedì" non viene letto anche come la data "lunedì".
  const rec = findRecurrence(text, todayKey);
  if (rec) {
    matches.push({ kind: "recurrence", start: rec.index, end: rec.index + rec.length });
    cut.push([rec.index, rec.index + rec.length]);
    text = text.slice(0, rec.index) + " ".repeat(rec.length) + text.slice(rec.index + rec.length);
  }

  const date = findDate(text, todayKey);
  if (date) {
    matches.push({ kind: "date", start: date.index, end: date.index + date.length });
    cut.push([date.index, date.index + date.length]);
  }

  let time: string | null = null;
  const t = RE_TIME.exec(text);
  const overlapsDate = t && date && t.index < date.index + date.length && date.index < t.index + t[0].length;
  if (t && !overlapsDate) {
    const h = Number(t[1] ?? t[3]);
    const min = Number(t[2] ?? t[4] ?? 0);
    if (h <= 23 && min <= 59) {
      time = `${pad(h)}:${pad(min)}`;
      matches.push({ kind: "time", start: t.index, end: t.index + t[0].length });
      cut.push([t.index, t.index + t[0].length]);
    }
  }

  let priority: QuickAddPriority | null = null;
  const p = RE_PRIORITY.exec(text);
  if (p) {
    priority = PRIORITIES[p[1]];
    matches.push({ kind: "priority", start: p.index, end: p.index + p[0].length });
    cut.push([p.index, p.index + p[0].length]);
  }

  const task = RE_TASK.exec(text);
  const taskCode = task ? task[1] : null;
  if (task) matches.push({ kind: "task", start: task.index, end: task.index + task[0].length });

  let title = text;
  for (const [s, e] of [...cut].sort((a, b) => b[0] - a[0])) title = title.slice(0, s) + title.slice(e);
  title = title.replace(/\s+/g, " ").trim();

  return {
    title,
    dueDate: date?.key ?? rec?.startKey ?? (time ? todayKey : null),
    time,
    priority,
    taskCode,
    recurrence: rec?.rule ?? null,
    matches: matches.sort((a, b) => a.start - b.start),
  };
}
