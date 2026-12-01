import { displayUserName } from "@/lib/user-name";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { dayKeyInTz } from "@/lib/datetime";
import { NotFoundError } from "@/lib/errors";
import { hasModuleAccess } from "@/lib/permissions";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import {
  canManageInvoices,
  canReadInvoices,
} from "@/modules/invoices/invoice.permissions";
import { getInvoice } from "@/modules/invoices/invoice.service";
import { canManageMoney } from "@/modules/money/money.permissions";
import { listAccounts } from "@/modules/money/money.service";
import { canManagePayments } from "@/modules/payments/payment.permissions";
import { listPayments } from "@/modules/payments/payment.service";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { getProject } from "@/modules/projects/project.service";
import { canReadQuotes } from "@/modules/quotes/quote.permissions";
import { getQuote } from "@/modules/quotes/quote.service";
import { getSettings } from "@/modules/settings/settings.service";
import { canListUsers } from "@/modules/users/user.permissions";
import { listUsers, resolveUserNames } from "@/modules/users/user.service";
import { DocumentActivityCard } from "../../_components/document-activity-card";
import { EntityAttachmentsCard } from "../../_components/entity-attachments-card";
import { PageDropZone } from "../../_components/page-drop-zone";
import { ListRowsSkeleton } from "../../_components/page-skeletons";
import { SectionCard } from "../../_components/section-card";
import { InvoiceCollectionPanel } from "./invoice-collection-panel";
import { InvoiceDetailsCard, InvoiceNotesCard } from "./invoice-details-card";
import { InvoiceEditDialog } from "./invoice-edit-dialog";
import { InvoiceHeader } from "./invoice-header";
import { InvoiceLinesCard } from "./invoice-lines-card";
import { invoiceCollection } from "./invoice-metrics";
import { InvoicePaymentsCard } from "./invoice-payments-card";

/**
 * Scheda fattura, sullo schema di cliente e progetto: testata con stato e
 * kebab, poi il pannello dell'incasso (quanto manca, entro quando, come
 * registrarlo) e due colonne — incassi, righe e attività al centro; dettagli,
 * note e allegati nel rail. La modifica sta in un dialog.
 */
export default async function FatturaDettaglioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");
  if (!canReadInvoices(actor)) redirect("/dashboard");

  const { id } = await params;
  const invoice = await getInvoice(actor, id).catch((e) => {
    if (e instanceof NotFoundError) return null;
    throw e;
  });
  if (!invoice) notFound();

  const manage = canManageInvoices(actor);
  // Registrare un incasso crea un movimento sul conto: servono incassi e soldi.
  const canCollect = manage && canManagePayments(actor) && canManageMoney(actor);
  const canClients = canReadClients(actor);

  // Query secondarie indipendenti in parallelo.
  const [clients, issuerNames, formUsers, accounts, payments, quote, project] = await Promise.all([
    canClients ? listClientOptions(actor) : [],
    // Solo per mostrare l'emittente; se la lettura fallisce il nome resta assente.
    invoice.issuedByUserId
      ? resolveUserNames([invoice.issuedByUserId]).catch(() => null)
      : new Map<string, string>(),
    manage && canListUsers(actor) ? listUsers(actor) : null,
    canCollect ? listAccounts(actor) : null,
    canManagePayments(actor)
      ? listPayments(actor, { invoiceId: id, pageSize: 100 }).then((r) => r.items)
      : null,
    invoice.quoteId && canReadQuotes(actor)
      ? getQuote(actor, invoice.quoteId).catch(() => null)
      : null,
    invoice.projectId && canReadProjects(actor)
      ? getProject(actor, invoice.projectId).catch(() => null)
      : null,
  ]);

  // Memoizzata per richiesta (la legge anche il layout).
  const { invoicingMode } = await getSettings();
  const clientName = canClients
    ? (clients.find((c) => c.id === invoice.clientId)?.name ?? null)
    : null;
  const issuerName =
    invoice.issuedByUserId && issuerNames
      ? displayUserName(issuerNames.get(invoice.issuedByUserId))
      : null;
  // Incassi in ordine di data (ricevuti o attesi): la lista si legge come una storia.
  const orderedPayments = [...(payments ?? [])].sort(
    (a, b) =>
      (a.paymentDate ?? a.expectedDate ?? a.createdAt).getTime() -
      (b.paymentDate ?? b.expectedDate ?? b.createdAt).getTime(),
  );
  const collection = invoiceCollection(invoice, orderedPayments);
  const expectedPayments = orderedPayments.filter((p) => p.status === "expected");
  const quoteRef = quote ? { id: quote.id, number: quote.number, title: quote.title } : null;
  const collect = accounts
    ? {
        accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
        defaultDate: dayKeyInTz(new Date()),
      }
    : null;
  const projectRef = project ? { id: project.id, name: project.name } : null;

  return (
    <PageDropZone
      entityType="invoice"
      entityId={id}
      clientId={invoice.clientId}
      canUpload={hasModuleAccess(actor, "attachments", "write")}
    >
      <div className="space-y-4">
        <InvoiceHeader
          invoice={invoice}
          manage={manage}
          clientName={clientName}
          clients={clients}
          project={projectRef}
          quote={quoteRef}
          issuerName={issuerName}
        />

        {invoice.status !== "cancelled" ? (
          <InvoiceCollectionPanel
            invoice={invoice}
            collection={collection}
            nextExpected={
              expectedPayments.length > 0
                ? { date: expectedPayments[0].expectedDate, count: expectedPayments.length }
                : null
            }
            payments={collect}
          />
        ) : null}

        {/* `grid-cols-1` esplicito: senza, sotto `lg` la colonna implicita si
            dimensiona sul min-content dei figli e le card sbordano (v. scheda
            cliente). */}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            {payments ? (
              <InvoicePaymentsCard
                payments={orderedPayments}
                collect={collect}
                invoiceClosed={invoice.status === "paid" || invoice.status === "cancelled"}
                marcaDaBolloAmount={invoice.marcaDaBolloApplied ? invoice.marcaDaBolloAmount : 0}
              />
            ) : null}
            <InvoiceLinesCard invoice={invoice} manage={manage} />
            <Suspense
              fallback={
                <SectionCard id="attivita" title="Attività">
                  <ListRowsSkeleton rows={3} />
                </SectionCard>
              }
            >
              <DocumentActivityCard
                actor={actor}
                selfEntityId={invoice.id}
                refs={[
                  { entityType: "Invoice", entityId: invoice.id },
                  ...orderedPayments.map((p) => ({
                    entityType: "Payment" as const,
                    entityId: p.id,
                  })),
                ]}
              />
            </Suspense>
          </div>

          <div className="space-y-4">
            <InvoiceDetailsCard
              invoice={invoice}
              manage={manage}
              clientName={clientName}
              project={projectRef}
              quote={quoteRef}
              issuerName={issuerName}
              invoicingMode={invoicingMode}
            />
            <InvoiceNotesCard notes={invoice.notes} />
            <Suspense
              fallback={
                <SectionCard id="allegati" title="Allegati">
                  <ListRowsSkeleton rows={2} />
                </SectionCard>
              }
            >
              <EntityAttachmentsCard
                actor={actor}
                entityType="invoice"
                entityId={invoice.id}
                clientId={invoice.clientId}
              />
            </Suspense>
          </div>
        </div>

        {manage ? (
          <InvoiceEditDialog
            invoice={invoice}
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
