import { dayKeyInTz } from "@/lib/datetime";

export interface GoogleCalendarLinkInput {
  title: string;
  description?: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  /** Link di ritorno verso l'evento HUB, appeso alla description. null in creazione. */
  detailsUrl?: string | null;
  /** Email degli invitati (guest) da precompilare nel link. */
  guestEmails?: string[];
}

const GOOGLE_CALENDAR_BASE = "https://calendar.google.com/calendar/render";

/** Date UTC → "YYYYMMDDTHHmmssZ" (istante esatto, nessuna conversione tz). */
function formatUtcTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
}

/** Aggiunge `days` a una date-key "YYYY-MM-DD" (aritmetica di calendario pura). */
function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return (
    String(next.getUTCFullYear()) +
    String(next.getUTCMonth() + 1).padStart(2, "0") +
    String(next.getUTCDate()).padStart(2, "0")
  );
}

/**
 * Link "quick add" di Google Calendar per un evento HUB (nessuna API, nessun
 * OAuth: solo un URL con i parametri precompilati).
 */
export function buildGoogleCalendarUrl(input: GoogleCalendarLinkInput): string {
  const params = new URLSearchParams();
  params.set("action", "TEMPLATE");
  params.set("text", input.title);

  if (input.allDay) {
    // IMPORTANTE: usare dayKeyInTz (data-calendario Rome), MAI getUTCDate/
    // getUTCFullYear grezzi. Gli istanti all-day sono salvati come
    // mezzanotte/23:59 Rome shiftate in UTC (wallTimeToUtc): in CEST
    // (Rome = UTC+2, ~7 mesi l'anno) la mezzanotte Rome è le 22:00 UTC del
    // giorno PRIMA, quindi getUTCDate() darebbe la data sbagliata.
    const startKey = dayKeyInTz(input.startAt); // "YYYY-MM-DD"
    const endKey = dayKeyInTz(input.endAt);
    // Google Calendar usa un range end-ESCLUSIVO per gli eventi all-day;
    // il nostro endAt interno è inclusivo (23:59 dello stesso giorno,
    // vedi eventTimes() in actions.ts) → serve +1 giorno.
    params.set("dates", `${startKey.replace(/-/g, "")}/${addDaysToDateKey(endKey, 1)}`);
  } else {
    params.set("dates", `${formatUtcTimestamp(input.startAt)}/${formatUtcTimestamp(input.endAt)}`);
  }

  const detailParts: string[] = [];
  if (input.description?.trim()) detailParts.push(input.description.trim());
  if (input.detailsUrl) detailParts.push(`Vedi su HUB: ${input.detailsUrl}`);
  if (detailParts.length > 0) params.set("details", detailParts.join("\n\n"));

  if (input.guestEmails && input.guestEmails.length > 0) {
    params.set("add", input.guestEmails.join(","));
  }

  return `${GOOGLE_CALENDAR_BASE}?${params.toString()}`;
}

/**
 * Email Google Calendar degli "interessati" selezionati che ne hanno impostata
 * una. Chi non l'ha impostata viene escluso silenziosamente (nessun invito).
 */
export function selectGuestEmails(
  users: { id: string; googleCalendarEmail: string | null }[],
  participantIds: Set<string>,
): string[] {
  return users
    .filter((u) => participantIds.has(u.id) && u.googleCalendarEmail)
    .map((u) => u.googleCalendarEmail as string);
}
