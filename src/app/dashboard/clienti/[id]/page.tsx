import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { formatBytes } from "@/lib/format-size";
import { hasModuleAccess } from "@/lib/permissions";
import { canManageCalendar } from "@/modules/calendar/calendar.permissions";
import { canManageClients } from "@/modules/clients/client.permissions";
import {
  CLIENT_LOGO_MIME_TYPES,
  MAX_CLIENT_LOGO_BYTES,
} from "@/modules/clients/client.schema";
import { getClient } from "@/modules/clients/client.service";
import { canReadFileShares } from "@/modules/file-shares/file-share.permissions";
import { canManageInvoices, canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { listInvoices } from "@/modules/invoices/invoice.service";
import { canReadPayments } from "@/modules/payments/payment.permissions";
import { canManageRecurringIncomes } from "@/modules/recurring-incomes/recurring-income.permissions";
import { canManageQuotes, canReadQuotes } from "@/modules/quotes/quote.permissions";
import { listQuotes } from "@/modules/quotes/quote.service";
import { listProjects } from "@/modules/projects/project.service";
import { getDefaultTaxRateForIssuer, getSettings } from "@/modules/settings/settings.service";
import { listTasks } from "@/modules/tasks/task.service";
import { listUserOptions } from "@/modules/users/user.service";
import { PageDropZone } from "../../_components/page-drop-zone";
import { addContactAction, removeContactAction, uploadClientLogoAction } from "../actions";
import { ContactsCard } from "../../_components/contacts-card";
import { ListRowsSkeleton } from "../../_components/page-skeletons";
import { ClientActivityCard } from "./client-activity-card";
import { ClientAttachmentsCard } from "./client-attachments-card";
import {
  ClientCommercialCards,
  ClientPaymentsCard,
} from "./client-commercial-cards";
import { ClientCommunicationsCard } from "./client-communications-card";
import { ClientDetailsCard } from "./client-details-card";
import { ClientHeader } from "./client-header";
import { ClientKnowledgeCard } from "./client-knowledge-card";
import { ClientKpi } from "./client-kpi";
import { ClientLogoCard } from "./client-logo-card";
import { ClientNotesCard } from "./client-notes-card";
import { ClientRecurringIncomesCard } from "./client-recurring-incomes-card";
import { ClientQuickActions } from "./client-quick-actions";
import { SectionCard } from "../../_components/section-card";
import { ClientSectionNav } from "./client-section-nav";
import { ClientSharesCard } from "./client-shares-card";
import { ClientTagsCard } from "./client-tags-card";
import { ClientTimelineCard } from "./client-timeline-card";
import { ClientUpcomingEvents } from "./client-upcoming-events";

export default async function ClienteDettaglioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { id } = await params;
  const client = await getClient(actor, id).catch((e) => {
    if (e instanceof NotFoundError) return null;
    throw e;
  });
  if (!client) notFound();

  const manage = canManageClients(actor);
  // Lettura per modulo, non un "economico" unico: i default di ruolo sono
  // diversi (un member legge i preventivi ma non fatture e incassi) e ogni
  // card/KPI deve seguire il permesso del proprio modulo.
  const canQuotes = canReadQuotes(actor);
  const canInvoices = canReadInvoices(actor);
  const canPayments = canReadPayments(actor);
  // Il modulo incassi ricorrenti non ha un livello di sola lettura: la card
  // segue il "manage", come la voce di sidebar.
  const canRecurringIncomes = canManageRecurringIncomes(actor);

  // Azioni rapide: creare un documento richiede il livello "manage" del
  // modulo, non la sola lettura che governa le card.
  const canCreateQuotes = canManageQuotes(actor);
  const canCreateInvoices = canManageInvoices(actor);
  const canCreateEvents = canManageCalendar(actor);
  // La card «Prossimi eventi» si accende sulla sola lettura del calendario
  // (`listEvents` la fa sparire senza), che è meno del "manage" richiesto per
  // creare un evento: il chip della barra sezioni segue quella, non l'azione.
  const canReadEvents = hasModuleAccess(actor, "calendar", "read");
  // Card «Condivisioni»: dietro la lettura del modulo, come la voce di sidebar.
  // Il quick-create dentro la card chiede in più il "manage", e lo verifica da sé.
  const canShares = canReadFileShares(actor);
  const needsBilling = canCreateQuotes || canCreateInvoices;

  // Solo ciò che serve subito per i KPI sempre visibili (progetti, task,
  // preventivi, fatture) e per i dialog delle azioni rapide: il resto
  // (timeline, incassi, note, comunicazioni, tag, allegati) è sotto la piega e
  // stream in autonomia dentro <Suspense>, ognuno con la propria query.
  const [projects, tasks, quotes, invoices, userOptions, defaultTaxRate, settings] =
    await Promise.all([
      listProjects(actor, { clientId: client.id, pageSize: 50 }).catch(() => null),
      listTasks(actor, { clientId: client.id, pageSize: 50 }).catch(() => null),
      canQuotes
        ? listQuotes(actor, { clientId: client.id, pageSize: 50 }).catch(() => null)
        : Promise.resolve(null),
      canInvoices
        ? listInvoices(actor, { clientId: client.id, pageSize: 50 }).catch(() => null)
        : Promise.resolve(null),
      // Emittenti dei documenti e partecipanti degli eventi: una query sola,
      // e solo se almeno uno dei dialog che la usano è raggiungibile.
      needsBilling || canCreateEvents
        ? listUserOptions(actor).catch(() => [])
        : Promise.resolve(null),
      // IVA di default del preventivo/fattura. Se non si riesce a leggerla si
      // resta senza bottoni economici: meglio che precompilare un'aliquota
      // inventata su un documento fiscale.
      needsBilling
        ? getDefaultTaxRateForIssuer(actor.id).catch(() => null)
        : Promise.resolve(null),
      getSettings(),
    ]);

  const billing =
    needsBilling && userOptions && defaultTaxRate !== null
      ? {
          // L'emittente di default è l'utente corrente (voce vuota del select):
          // in lista comparirebbe due volte.
          users: userOptions
            .filter((u) => u.id !== actor.id)
            .map((u) => ({ id: u.id, name: u.name })),
          currentUserName: actor.name,
          defaultTaxRate,
          invoicingMode: settings.invoicingMode,
        }
      : null;

  const path = `/dashboard/clienti/${client.id}`;

  return (
    <PageDropZone
      entityType="client"
      entityId={client.id}
      canUpload={manage}
      targets={[
        {
          id: "logo",
          label: "Logo cliente",
          hint: `PNG, JPEG, WebP o SVG, massimo ${formatBytes(MAX_CLIENT_LOGO_BYTES)}`,
          icon: "image",
          accept: CLIENT_LOGO_MIME_TYPES,
          maxBytes: MAX_CLIENT_LOGO_BYTES,
          single: true,
          action: uploadClientLogoAction,
          fields: { clientId: client.id },
          success: "Logo aggiornato",
        },
      ]}
    >
    {/* `pb` sotto `md`: in fondo alla pagina c'è il form della card Tag e il FAB
        «Nuova nota» (fisso in basso a destra) ci finirebbe sopra. */}
    <div className="space-y-4 pb-16 md:pb-0">
      <ClientHeader client={client} manage={manage} />
      <ClientQuickActions
        clientId={client.id}
        clientName={client.name}
        manage={manage}
        canQuotes={canCreateQuotes}
        canInvoices={canCreateInvoices}
        canEvents={canCreateEvents}
        canCommunications={hasModuleAccess(actor, "communications", "read")}
        billing={billing}
        calendarUsers={canCreateEvents ? (userOptions ?? []) : null}
      />
      {/* Solo sotto `lg`, dove le card sono una pila unica: i chip portano alle
          stesse ancore dei KPI. I flag sono quelli con cui qui sotto si decide
          se la card esiste. */}
      <ClientSectionNav
        canQuotes={Boolean(quotes)}
        canInvoices={Boolean(invoices)}
        canPayments={canPayments}
        canRecurringIncomes={canRecurringIncomes}
        canActivity={Boolean(projects || tasks)}
        canShares={canShares}
        canEvents={canReadEvents}
      />
      <ClientKpi
        projects={projects}
        tasks={tasks}
        quotes={quotes}
        invoices={invoices}
      />

      {/* Due colonne da `lg` in su: colonna principale e rail, nell'ordine del
          DOM (niente più col-start/row-start espliciti). In colonna singola si
          legge nello stesso ordine — timeline per prima, il rail in coda: i
          recapiti sono già nella striscia dell'header e ai Dati si arriva con
          la barra delle sezioni qui sopra. */}
      {/* `grid-cols-1` esplicito: senza, sotto `lg` la colonna implicita è
          `auto` e si dimensiona sul min-content dei figli, che a 390px è più
          largo dello schermo (le card sbordavano a destra). `grid-cols-1` in
          Tailwind è `repeat(1,minmax(0,1fr))`, quindi la colonna può
          restringersi e le righe dentro le card tornano a troncare. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <ClientCommercialCards
            clientId={client.id}
            quotes={quotes}
            invoices={invoices}
          />

          {canPayments ? (
            <Suspense
              fallback={
                <SectionCard id="incassi" title="Incassi">
                  <ListRowsSkeleton rows={3} />
                </SectionCard>
              }
            >
              <ClientPaymentsCard actor={actor} clientId={client.id} />
            </Suspense>
          ) : null}

          {canRecurringIncomes ? (
            <Suspense
              fallback={
                <SectionCard id="incassi-ricorrenti" title="Incassi ricorrenti">
                  <ListRowsSkeleton rows={2} />
                </SectionCard>
              }
            >
              <ClientRecurringIncomesCard actor={actor} clientId={client.id} />
            </Suspense>
          ) : null}

          <Suspense
            fallback={
              <SectionCard id="note" title="Note">
                <ListRowsSkeleton rows={3} />
              </SectionCard>
            }
          >
            <ClientNotesCard actor={actor} clientId={client.id} />
          </Suspense>

          {/* Subito sotto le note: stessa famiglia (modulo notes), ma la KB è
              il sapere durevole sul cliente — separata dalle note operative. */}
          <Suspense
            fallback={
              <SectionCard id="knowledge" title="Knowledge base">
                <ListRowsSkeleton rows={3} />
              </SectionCard>
            }
          >
            <ClientKnowledgeCard actor={actor} clientId={client.id} />
          </Suspense>

          <ClientActivityCard projects={projects} tasks={tasks} />

          <Suspense
            fallback={
              <SectionCard id="timeline" title="Attività recente">
                <ListRowsSkeleton rows={5} />
              </SectionCard>
            }
          >
            <ClientTimelineCard actor={actor} clientId={client.id} />
          </Suspense>

          <Suspense
            fallback={
              <SectionCard id="comunicazioni" title="Comunicazioni">
                <ListRowsSkeleton rows={4} />
              </SectionCard>
            }
          >
            <ClientCommunicationsCard
              actor={actor}
              clientId={client.id}
              path={path}
            />
          </Suspense>
        </div>

        <div className="space-y-4">
          <ClientDetailsCard client={client} manage={manage} />

          {/* Sotto l'anagrafica: il logo è un dato del cliente, e da qui
              arriva in testata ai suoi preventivi. */}
          <Suspense
            fallback={
              <SectionCard id="logo" title="Logo">
                <ListRowsSkeleton rows={1} />
              </SectionCard>
            }
          >
            <ClientLogoCard clientId={client.id} manage={manage} />
          </Suspense>

          <ContactsCard
            ownerField="clientId"
            ownerId={client.id}
            contacts={client.contacts}
            manage={manage}
            addAction={addContactAction}
            removeAction={removeContactAction.bind(null, client.id)}
            dialogDescription="Referente di questo cliente: solo il nome è obbligatorio."
            emptyHint="I referenti di questo cliente compariranno qui."
          />

          <Suspense
            fallback={
              <SectionCard id="allegati" title="Allegati">
                <ListRowsSkeleton rows={2} />
              </SectionCard>
            }
          >
            <ClientAttachmentsCard
              actor={actor}
              clientId={client.id}
              manage={manage}
            />
          </Suspense>

          {canShares ? (
            <Suspense
              fallback={
                <SectionCard id="condivisioni" title="Condivisioni">
                  <ListRowsSkeleton rows={2} />
                </SectionCard>
              }
            >
              <ClientSharesCard
                actor={actor}
                clientId={client.id}
                clientName={client.name}
              />
            </Suspense>
          ) : null}

          <Suspense
            fallback={
              <SectionCard id="eventi" title="Prossimi eventi">
                <ListRowsSkeleton rows={2} />
              </SectionCard>
            }
          >
            <ClientUpcomingEvents actor={actor} clientId={client.id} />
          </Suspense>

          <Suspense
            fallback={
              <SectionCard id="tag" title="Tag">
                <ListRowsSkeleton rows={1} />
              </SectionCard>
            }
          >
            <ClientTagsCard actor={actor} clientId={client.id} manage={manage} />
          </Suspense>
        </div>
      </div>
    </div>
    </PageDropZone>
  );
}
