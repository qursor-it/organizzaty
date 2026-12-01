import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

/**
 * Gestione timezone centralizzata. Regola: le date si salvano in UTC, si
 * mostrano in `Europe/Rome`. Gli input `datetime-local` rappresentano l'ora di
 * parete in `Europe/Rome` e vanno convertiti in istante UTC prima del salvataggio.
 */
export const APP_TIMEZONE = "Europe/Rome";

/** "YYYY-MM-DDTHH:mm" (ora locale Rome) → istante UTC. DST-aware. */
export function wallTimeToUtc(wall: string, tz: string = APP_TIMEZONE): Date {
  return fromZonedTime(wall, tz);
}

/** Istante UTC → valore per `<input type="datetime-local">` in ora Rome. */
export function utcToWallInput(date: Date, tz: string = APP_TIMEZONE): string {
  return formatInTimeZone(date, tz, "yyyy-MM-dd'T'HH:mm");
}

/** "YYYY-MM-DD" nel fuso Rome (per raggruppare gli eventi per giorno). */
export function dayKeyInTz(date: Date, tz: string = APP_TIMEZONE): string {
  return formatInTimeZone(date, tz, "yyyy-MM-dd");
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Lunedì (chiave "YYYY-MM-DD") della settimana che contiene la chiave-giorno
 * data. Opera in aritmetica UTC sulle chiavi, quindi è indipendente da DST:
 * il fuso è già stato applicato quando la chiave è stata prodotta (dayKeyInTz).
 */
export function mondayKeyOf(dayKey: string): string {
  const d = new Date(`${dayKey}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - offset * DAY_MS).toISOString().slice(0, 10);
}

/** Somma `days` giorni (anche negativi) a una chiave-giorno "YYYY-MM-DD". */
export function addDaysToKey(dayKey: string, days: number): string {
  const d = new Date(`${dayKey}T00:00:00Z`);
  return new Date(d.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

// Cache dei formatter Intl: costruirli è costoso e formatRome/romeHourFloat
// vengono chiamate per ogni card/riga nelle liste.
const dateTimeFormatCache = new Map<string, Intl.DateTimeFormat>();

function getDateTimeFormat(
  locale: string,
  tz: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}|${tz}|${JSON.stringify(options)}`;
  let formatter = dateTimeFormatCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { timeZone: tz, ...options });
    dateTimeFormatCache.set(key, formatter);
  }
  return formatter;
}

/** True se `date` è una Date valida (non NaN). */
export function isValidDate(date: unknown): date is Date {
  return date instanceof Date && !Number.isNaN(date.getTime());
}

/**
 * Formattazione leggibile (italiano) nel fuso Rome. Tollerante alle date non
 * valide: un singolo record con timestamp corrotto (es. dati migrati da
 * Dolibarr) non deve far crashare l'intera lista con `RangeError: Invalid time
 * value`; in quel caso ritorna un placeholder.
 */
export function formatRome(
  date: Date,
  options: Intl.DateTimeFormatOptions,
  tz: string = APP_TIMEZONE,
): string {
  if (!isValidDate(date)) return "—";
  return getDateTimeFormat("it-IT", tz, options).format(date);
}

/** Solo l'orario "HH:mm" nel fuso Rome. */
export function timeInRome(date: Date): string {
  return formatRome(date, { hour: "2-digit", minute: "2-digit" });
}

const ROME_HOUR_FLOAT_OPTIONS: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
};

/** Ora del giorno (0–24, con frazione di minuti) nel fuso Rome. Per il posizionamento. */
export function romeHourFloat(date: Date, tz: string = APP_TIMEZONE): number {
  const parts = getDateTimeFormat("en-GB", tz, ROME_HOUR_FLOAT_OPTIONS).formatToParts(
    date,
  );
  let h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  if (h === 24) h = 0;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h + m / 60;
}
