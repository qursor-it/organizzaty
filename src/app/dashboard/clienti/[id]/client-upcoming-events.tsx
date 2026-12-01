import Link from "next/link";
import { CalendarDays } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { formatRome, timeInRome } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { listEvents } from "@/modules/calendar/calendar.service";
import { displayUserName } from "@/lib/user-name";
import { resolveUserNames } from "@/modules/users/user.service";
import { EVENT_SOLID_CLASS, eventTone } from "../../calendario/event-tone";
import { SectionCard, SectionLink } from "../../_components/section-card";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/** Quanti appuntamenti mostra il rail prima di rimandare al calendario. */
const MAX_EVENTS = 3;

/**
 * Card «Prossimi eventi»: gli appuntamenti futuri di questo cliente, nello
 * stesso linguaggio delle card agenda del calendario (barra verticale a tono
 * cliente, colonna data/ora, titolo e sottotitolo muted).
 *
 * Il filtro "da adesso in poi" è `from` di `listEventsQuerySchema`, con
 * l'ordinamento `startAt asc` del repository: i tre più vicini sono le prime
 * tre righe della query, senza tagli lato applicativo.
 *
 * Chi non ha accesso al modulo calendario non vede la card (`listEvents`
 * lancia PermissionDeniedError): stessa convenzione delle card economiche
 * della colonna sinistra, che spariscono invece di mostrarsi vuote.
 */
export async function ClientUpcomingEvents({
  actor,
  clientId,
}: {
  actor: CurrentUser;
  clientId: string;
}) {
  const events = await listEvents(actor, {
    clientId,
    from: new Date(),
    pageSize: MAX_EVENTS,
  }).catch(() => null);
  if (!events) return null;

  // I nomi servono solo se qualche evento ha partecipanti interni.
  const participantIds = [...new Set(events.items.flatMap((e) => e.participants.map((p) => p.userId)))];
  const userNames = participantIds.length > 0 ? await resolveUserNames(participantIds).catch(() => new Map<string, string>()) : new Map<string, string>();
  const tone = eventTone(clientId);

  return (
    <SectionCard
      id="eventi"
      title="Prossimi eventi"
      icon={CalendarDays}
      action={<SectionLink href="/dashboard/calendario" label="Calendario" />}
    >
      {events.items.length === 0 ? (
        <EmptyState
          title="Nessun evento in programma"
          hint="Gli appuntamenti con questo cliente compariranno qui."
        />
      ) : (
        <div className="space-y-2">
          {events.items.map((e) => {
            const guests = [
              ...e.participants.map((p) => displayUserName(userNames.get(p.userId))),
              ...e.externalGuestEmails,
            ];
            const subtitle =
              guests.length > 0 ? guests.join(", ") : (e.description ?? null);
            return (
              <Link
                key={e.id}
                href={`/dashboard/calendario?event=${e.id}`}
                className="flex items-center gap-3 rounded-lg border bg-background p-2.5 transition-colors hover:bg-accent/50"
              >
                <span
                  className={cn(
                    "h-9 w-1 shrink-0 self-stretch rounded-full",
                    EVENT_SOLID_CLASS[tone],
                  )}
                />
                <span className="w-12 shrink-0 text-sm tabular-nums text-muted-foreground">
                  <span className="block font-semibold text-foreground">
                    {formatRome(e.startAt, { day: "2-digit", month: "short" })}
                  </span>
                  {e.allDay ? (
                    <span className="text-xs leading-tight">Tutto il giorno</span>
                  ) : (
                    timeInRome(e.startAt)
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{e.title}</span>
                  {subtitle ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {subtitle}
                    </span>
                  ) : null}
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}
