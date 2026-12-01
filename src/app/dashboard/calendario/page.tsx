import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { dayKeyInTz, formatRome } from "@/lib/datetime";
import { listClientOptions } from "@/modules/clients/client.service";
import { getEvent, listEvents } from "@/modules/calendar/calendar.service";
import { listActivitiesInRange } from "@/modules/activities/activity.service";
import { listPendingProposalsInRange } from "@/modules/call-proposals/call-proposal.service";
import {
  canConfirmOrCancelProposal,
  canManageCallProposals,
} from "@/modules/call-proposals/call-proposal.permissions";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { PageHeader } from "../_components/page-header";
import { CalendarBoard, NewEventButton, type CalendarNav } from "./calendar-board";
import type { EditableEvent } from "./event-dialog";

const MONTHS = [
  "Gennaio",
  "Febbraio",
  "Marzo",
  "Aprile",
  "Maggio",
  "Giugno",
  "Luglio",
  "Agosto",
  "Settembre",
  "Ottobre",
  "Novembre",
  "Dicembre",
];

const DAY = 86_400_000;

function dateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Anchor (mezzanotte UTC) dal parametro `date` o da oggi (data Rome). */
function parseAnchor(raw: string | undefined): Date {
  const key = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : dayKeyInTz(new Date());
  return new Date(`${key}T00:00:00Z`);
}

export default async function CalendarioPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; date?: string; event?: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const sp = await searchParams;
  const view: "month" | "week" | "agenda" =
    sp.view === "week" ? "week" : sp.view === "agenda" ? "agenda" : "month";
  const anchor = parseAnchor(sp.date);
  const anchorKey = dateKey(anchor);
  const todayKey = dayKeyInTz(new Date());

  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth();

  // Settimana (lunedì) dell'anchor.
  const weekOffset = (anchor.getUTCDay() + 6) % 7;
  const weekStart = new Date(anchor.getTime() - weekOffset * DAY);

  // Finestra dati + navigazione, dipendenti dalla vista.
  let from: Date;
  let to: Date;
  let nav: CalendarNav;

  if (view === "week") {
    from = weekStart;
    to = new Date(weekStart.getTime() + 7 * DAY);
    const sunday = new Date(weekStart.getTime() + 6 * DAY);
    nav = {
      prevHref: `?view=week&date=${dateKey(new Date(weekStart.getTime() - 7 * DAY))}`,
      nextHref: `?view=week&date=${dateKey(new Date(weekStart.getTime() + 7 * DAY))}`,
      // Freccia/swipe mobile: sempre di una settimana, conservando la vista.
      mobilePrevHref: `?view=week&date=${dateKey(new Date(anchor.getTime() - 7 * DAY))}`,
      mobileNextHref: `?view=week&date=${dateKey(new Date(anchor.getTime() + 7 * DAY))}`,
      todayHref: `?view=week&date=${todayKey}`,
      label: `${formatRome(weekStart, { day: "2-digit", month: "short" })} – ${formatRome(sunday, { day: "2-digit", month: "short", year: "numeric" })}`,
      monthViewHref: `?view=month&date=${anchorKey}`,
      weekViewHref: `?view=week&date=${anchorKey}`,
      agendaViewHref: `?view=agenda&date=${anchorKey}`,
    };
  } else {
    // "month" e "agenda" condividono la stessa finestra dati (griglia del
    // mese, 42 giorni): l'agenda desktop è la stessa lista raggruppata della
    // sezione mobile, solo su un periodo mensile invece che settimanale.
    const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const offset = (firstDow + 6) % 7;
    from = new Date(Date.UTC(year, month, 1 - offset));
    to = new Date(Date.UTC(year, month, 1 - offset + 42));
    nav = {
      prevHref: `?view=${view}&date=${dateKey(new Date(Date.UTC(year, month - 1, 1)))}`,
      nextHref: `?view=${view}&date=${dateKey(new Date(Date.UTC(year, month + 1, 1)))}`,
      // Freccia/swipe mobile: sempre di una settimana, conservando la vista.
      mobilePrevHref: `?view=${view}&date=${dateKey(new Date(anchor.getTime() - 7 * DAY))}`,
      mobileNextHref: `?view=${view}&date=${dateKey(new Date(anchor.getTime() + 7 * DAY))}`,
      todayHref: `?view=${view}&date=${todayKey}`,
      label: `${MONTHS[month]} ${year}`,
      monthViewHref: `?view=month&date=${anchorKey}`,
      weekViewHref: `?view=week&date=${anchorKey}`,
      agendaViewHref: `?view=agenda&date=${anchorKey}`,
    };
  }

  const [eventsRes, clients, users, pendingProposals, linkedEvent, activities] = await Promise.all([
    listEvents(actor, {
      from: from.toISOString(),
      to: to.toISOString(),
      pageSize: 100,
    }),
    listClientOptions(actor),
    listUserOptions(actor),
    canManageCallProposals(actor) ? listPendingProposalsInRange(actor, from, to) : [],
    // Deep-link da un link esterno (es. notifica Discord): ?event=<id> apre
    // subito il modal di modifica, anche se l'evento non è nel periodo mostrato.
    // Non dipende dalla finestra sopra: parte nello stesso Promise.all.
    sp.event ? getEvent(actor, sp.event).catch(() => null) : Promise.resolve(null),
    // Le attività con data dell'utente (sezione Attività): solo le sue.
    listActivitiesInRange(actor, from, to),
  ]);
  // Solo per mostrare i partecipanti: anche i membri disattivati hanno un nome.
  const userNames = Object.fromEntries(
    await resolveUserNames([
      ...eventsRes.items.flatMap((e) => e.participants.map((p) => p.userId)),
      ...(linkedEvent?.participants.map((p) => p.userId) ?? []),
      ...pendingProposals.flatMap((p) => [...p.invitedUserIds, ...p.slots.flatMap((s) => s.voterUserIds)]),
    ]),
  );
  const clientNames = new Map(clients.map((c) => [c.id, c.name]));
  const boardEvents = eventsRes.items.map((e) => ({
    id: e.id,
    title: e.title,
    description: e.description,
    startAt: e.startAt,
    endAt: e.endAt,
    allDay: e.allDay,
    clientId: e.clientId,
    clientName: e.clientId ? (clientNames.get(e.clientId) ?? null) : null,
    participantIds: e.participants.map((p) => p.userId),
    externalGuestEmails: e.externalGuestEmails,
    createdById: e.createdById,
  }));
  const boardProposals = pendingProposals.map((p) => ({
    ...p,
    canManage: canConfirmOrCancelProposal(actor, p.createdById),
  }));

  const initialEvent: EditableEvent | null = linkedEvent
    ? {
        id: linkedEvent.id,
        title: linkedEvent.title,
        description: linkedEvent.description,
        startAt: linkedEvent.startAt,
        endAt: linkedEvent.endAt,
        allDay: linkedEvent.allDay,
        clientId: linkedEvent.clientId,
        participantIds: linkedEvent.participants.map((p) => p.userId),
        externalGuestEmails: linkedEvent.externalGuestEmails,
      }
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Calendario"
        description={`${eventsRes.total} eventi nel periodo · calendario interno condiviso.`}
        actions={
          <>
            {canManageCallProposals(actor) ? (
              <Button asChild variant="outline">
                <Link href="/dashboard/calendario/proposte">Proposte di call</Link>
              </Button>
            ) : null}
            <NewEventButton clients={clients} users={users} />
          </>
        }
      />

      <CalendarBoard
        view={view}
        events={boardEvents}
        proposals={boardProposals}
        year={year}
        month={month}
        weekStart={weekStart}
        rangeFrom={from}
        rangeTo={to}
        clients={clients}
        users={users}
        userNames={userNames}
        currentUserId={actor.id}
        initialEvent={initialEvent}
        nav={nav}
        focusKey={anchorKey}
        activities={activities.map((a) => ({
          id: a.id,
          title: a.title,
          dayKey: a.dayKey,
          time: a.time,
          priority: a.priority,
          completedAt: a.completedAt,
        }))}
      />
    </div>
  );
}
