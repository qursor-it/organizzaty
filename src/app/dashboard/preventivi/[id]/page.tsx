import { displayUserName } from "@/lib/user-name";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { hasModuleAccess } from "@/lib/permissions";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { canManageInvoices, canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { listInvoices } from "@/modules/invoices/invoice.service";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { getProject } from "@/modules/projects/project.service";
import { canManageQuotes } from "@/modules/quotes/quote.permissions";
import { listQuoteVersions } from "@/modules/quotes/quote-version.service";
import { getQuote } from "@/modules/quotes/quote.service";
import { QUOTE_TEMPLATE_LEGACY } from "@/modules/quotes/quote.types";
import { getSettings } from "@/modules/settings/settings.service";
import { canListUsers } from "@/modules/users/user.permissions";
import { listUserOptions, listUsers, resolveUserNames } from "@/modules/users/user.service";
import { DocumentActivityCard } from "../../_components/document-activity-card";
import { EntityAttachmentsCard } from "../../_components/entity-attachments-card";
import { PageDropZone } from "../../_components/page-drop-zone";
import { ListRowsSkeleton } from "../../_components/page-skeletons";
import { SectionCard } from "../../_components/section-card";
import { QuoteDetailsCard } from "./quote-details-card";
import { QuoteEditDialog } from "./quote-edit-dialog";
import { QuoteHeader } from "./quote-header";
import { QuoteInvoicesCard } from "./quote-invoices-card";
import { QuoteKpi } from "./quote-kpi";
import { QuoteLinesCard } from "./quote-lines-card";
import { quoteNextStep, quoteSteps } from "./quote-metrics";
import { QuotePathCard } from "./quote-path-card";
import { QuoteQuickActions } from "./quote-quick-actions";
import { QuoteVersionsCard } from "./quote-versions-card";

/**
 * Scheda preventivo, sullo schema di cliente e progetto: testata con stato e
 * kebab, azioni rapide col prossimo passo, KPI, poi due colonne — fasi,
 * versioni e attività al centro; percorso, dettagli, fatture e allegati nel
 * rail. Attività e allegati fanno la propria query dentro un `<Suspense>`.
 */
export default async function PreventivoDettaglioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { id } = await params;
  const quote = await getQuote(actor, id).catch((e) => {
    if (e instanceof NotFoundError) return null;
    throw e;
  });
  if (!quote) notFound();

  const manage = canManageQuotes(actor);
  // I preventivi nati prima dell'editor restano sul form classico; tutti gli
  // altri si modificano solo dall'editor. Non è una preferenza estetica: il
  // form classico riscrive le righe da zero (LineItemsEditor manda titolo,
  // quantità, prezzo e sconto) e cancellerebbe sottotitolo, deliverable,
  // giornate e descrizione rich-text delle fasi.
  const legacy = quote.templateId === QUOTE_TEMPLATE_LEGACY;
  const canInvoices = canReadInvoices(actor);
  const canClients = canReadClients(actor);

  // Query secondarie indipendenti in parallelo.
  const [clients, issuerNames, formUsers, versions, invoices, project, attributionUsers] =
    await Promise.all([
    // L'elenco clienti appartiene al modulo clienti: senza `clients: read`
    // non si carica (lancerebbe), la testata resta senza nome del cliente e
    // il form legacy senza opzioni — il preventivo conserva il cliente che ha.
    canClients ? listClientOptions(actor) : [],
    // Solo per mostrare emittente e creatore; se la lettura fallisce i nomi restano assenti.
    resolveUserNames(
      [quote.issuedByUserId, quote.createdById].filter((u): u is string => !!u),
    ).catch(() => null),
    manage && legacy && canListUsers(actor) ? listUsers(actor) : null,
    // I legacy non hanno versioni per costruzione: nessuna query da fare.
    legacy ? null : listQuoteVersions(actor, id),
    canInvoices
      ? listInvoices(actor, { quoteId: id, pageSize: 20 })
          .then((r) => r.items)
          .catch(() => [])
      : null,
    quote.projectId && canReadProjects(actor)
      ? getProject(actor, quote.projectId).catch(() => null)
      : null,
    // Scelta di emittente e creatore: gli utenti dell'azienda, per chi può gestire.
    manage ? listUserOptions(actor).catch(() => []) : [],
  ]);

  // Memoizzata per richiesta (la legge anche il layout).
  const { invoicingMode } = await getSettings();
  const clientName = canClients
    ? (clients.find((c) => c.id === quote.clientId)?.name ?? null)
    : null;
  const issuerName =
    quote.issuedByUserId && issuerNames
      ? displayUserName(issuerNames.get(quote.issuedByUserId))
      : null;
  const creatorName =
    quote.createdById && issuerNames
      ? displayUserName(issuerNames.get(quote.createdById))
      : null;
  const latestVersion = versions ? (versions[0] ?? null) : undefined;
  const latestPdf =
    latestVersion && latestVersion.hasPdf
      ? {
          versionNumber: latestVersion.versionNumber,
          href: `/api/v1/quotes/${id}/versions/${latestVersion.id}/pdf`,
        }
      : null;
  const nextStep = quoteNextStep(quote.status, {
    canCreateInvoice: canManageInvoices(actor),
    // «Apri fattura» porta a quella viva: una annullata non è il seguito del preventivo.
    invoiceId: invoices?.find((inv) => inv.status !== "cancelled")?.id ?? null,
  });
  const steps = quoteSteps(quote.status, {
    createdAt: quote.createdAt,
    acceptedAt: quote.acceptedAt,
    rejectedAt: quote.rejectedAt,
    validUntil: quote.validUntil,
    invoicedAt: null,
  });
  const projectRef = project ? { id: project.id, name: project.name } : null;

  return (
    <PageDropZone
      entityType="quote"
      entityId={id}
      clientId={quote.clientId}
      canUpload={hasModuleAccess(actor, "attachments", "write")}
    >
      <div className="space-y-4">
        <QuoteHeader
          quote={quote}
          manage={manage}
          legacy={legacy}
          clientName={clientName}
          project={projectRef}
          issuerName={issuerName}
        />
        <QuoteQuickActions
          quoteId={quote.id}
          manage={manage}
          legacy={legacy}
          nextStep={nextStep}
          latestPdf={latestPdf}
          legacyPdfAvailable={quote.pdfs.length > 0}
        />
        <QuoteKpi quote={quote} latestVersion={latestVersion} />

        {/* `grid-cols-1` esplicito: senza, sotto `lg` la colonna implicita si
            dimensiona sul min-content dei figli e le card sbordano (v. scheda
            cliente). */}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            <QuoteLinesCard quote={quote} manage={manage} legacy={legacy} />
            {versions ? (
              <QuoteVersionsCard quoteId={id} versions={versions} manage={manage} />
            ) : null}
            <Suspense
              fallback={
                <SectionCard id="attivita" title="Attività">
                  <ListRowsSkeleton rows={3} />
                </SectionCard>
              }
            >
              <DocumentActivityCard
                actor={actor}
                selfEntityId={quote.id}
                refs={[
                  { entityType: "Quote", entityId: quote.id },
                  ...(invoices ?? []).map((inv) => ({
                    entityType: "Invoice" as const,
                    entityId: inv.id,
                  })),
                ]}
              />
            </Suspense>
          </div>

          <div className="space-y-4">
            <QuotePathCard status={quote.status} steps={steps} />
            <QuoteDetailsCard
              quote={quote}
              clientName={clientName}
              project={projectRef}
              issuerName={issuerName}
              creatorName={creatorName}
              invoicingMode={invoicingMode}
              attribution={
                manage
                  ? {
                      users: attributionUsers.map((u) => ({ id: u.id, name: u.name })),
                      issuedByUserId: quote.issuedByUserId,
                      createdById: quote.createdById,
                    }
                  : null
              }
            />
            {invoices ? <QuoteInvoicesCard status={quote.status} invoices={invoices} /> : null}
            <Suspense
              fallback={
                <SectionCard id="allegati" title="Allegati">
                  <ListRowsSkeleton rows={2} />
                </SectionCard>
              }
            >
              <EntityAttachmentsCard
                actor={actor}
                entityType="quote"
                entityId={quote.id}
                clientId={quote.clientId}
              />
            </Suspense>
          </div>
        </div>

        {manage && legacy ? (
          <QuoteEditDialog
            quote={quote}
            clients={clients}
            users={
              formUsers
                ?.filter((u) => u.id !== actor.id)
                .map((u) => ({ id: u.id, name: u.name })) ?? []
            }
            currentUserName={actor.name}
            invoicingMode={invoicingMode}
          />
        ) : null}
      </div>
    </PageDropZone>
  );
}
