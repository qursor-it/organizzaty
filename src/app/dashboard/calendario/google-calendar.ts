import { buildGoogleCalendarUrl } from "@/lib/google-calendar-link";

/**
 * Input già risolto (Date reali, non stringhe wall-time) per il link "quick
 * add" di Google Calendar di un evento. Estratto da event-dialog.tsx così sia
 * il dialog di creazione/modifica sia l'event-quick-view condividono la
 * stessa firma: chi chiama ha già convertito gli orari (form → UTC o, per il
 * quick-view, direttamente le Date del BoardEvent) e risolto gli invitati in
 * `guests`. La costruzione dell'URL vera e propria (formati data, gestione
 * all-day/DST) resta in @/lib/google-calendar-link, già testata su fusi orari
 * e cambi ora legale: questo modulo si limita a normalizzare i nomi dei campi
 * lato calendario.
 */
export interface GoogleCalendarEventInput {
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  /** Email da invitare (interessati interni con email impostata + esterni). */
  guests?: string[];
  /** Link di ritorno verso l'evento HUB, appeso alla description. Assente in creazione. */
  detailsUrl?: string | null;
}

/** URL "quick add" di Google Calendar per un evento HUB già risolto. */
export function googleCalendarUrl(input: GoogleCalendarEventInput): string {
  return buildGoogleCalendarUrl({
    title: input.title,
    description: input.description,
    startAt: input.startAt,
    endAt: input.endAt,
    allDay: input.allDay,
    detailsUrl: input.detailsUrl ?? null,
    guestEmails: input.guests ?? [],
  });
}
