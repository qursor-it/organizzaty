import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { formatEur } from "@/lib/format";
import { statusOptions } from "@/lib/status-badge";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { canManageQuotes, canReadQuotes } from "@/modules/quotes/quote.permissions";
import {
  getQuotesInvoicedTotal,
  getQuotesToInvoiceTotal,
  getQuotesTotal,
  listQuotes,
} from "@/modules/quotes/quote.service";
import { getDefaultTaxRateForIssuer, getSettings } from "@/modules/settings/settings.service";
import { canListUsers } from "@/modules/users/user.permissions";
import { listUsers } from "@/modules/users/user.service";
import { PageHeader } from "../_components/page-header";
import { QuoteCreateDialog } from "./quote-create-dialog";
import { QuoteDataTable, type QuoteRowData } from "./quote-data-table";

const BASE_PATH = "/dashboard/preventivi";

export default async function PreventiviPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    search?: string;
    clientId?: string;
    page?: string;
    pageSize?: string;
    sort?: string;
    dir?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canReadQuotes(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per vedere i preventivi.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const sort = sp.sort;
  const dir = sp.dir === "asc" || sp.dir === "desc" ? sp.dir : undefined;
  // Filtro cliente: è il link "Tutti →" della card Preventivi nella scheda
  // cliente. Vale anche per i totali di riepilogo, altrimenti l'intestazione
  // racconterebbe l'archivio intero sopra una lista di un solo cliente.
  const clientId = sp.clientId || undefined;
  const manage = canManageQuotes(actor);
  // Query indipendenti in parallelo: riduce la latenza alla più lenta.
  const [
    result,
    total,
    toInvoiceTotal,
    invoicedTotal,
    clients,
    usersRes,
    defaultTaxRate,
    settings,
  ] = await Promise.all([
      listQuotes(actor, {
        status: sp.status,
        search: sp.search,
        clientId,
        page: sp.page,
        pageSize: sp.pageSize,
        sort,
        dir,
      }),
      getQuotesTotal(actor, { status: sp.status, search: sp.search, clientId }),
      getQuotesToInvoiceTotal(actor, { search: sp.search, clientId }),
      getQuotesInvoicedTotal(actor, { search: sp.search, clientId }),
      // L'elenco clienti è del modulo CLIENTI (`listClientOptions` lancia
      // senza `clients: read`): chi ha i soli preventivi vede la lista con la
      // colonna cliente a "—", il filtro senza opzioni e nessun dialogo di
      // creazione — dove senza questo ripiego la pagina non si apriva affatto.
      canReadClients(actor) ? listClientOptions(actor) : [],
      canListUsers(actor) ? listUsers(actor) : null,
      getDefaultTaxRateForIssuer(actor.id),
      getSettings(),
    ]);
  const users =
    usersRes
      ?.filter((u) => u.id !== actor.id)
      .map((u) => ({ id: u.id, name: u.name })) ?? [];
  const clientName = new Map(clients.map((c) => [c.id, c.name]));

  const quotes: QuoteRowData[] = result.items.map((q) => ({
    id: q.id,
    number: q.number,
    clientName: clientName.get(q.clientId) ?? "—",
    title: q.title ?? "—",
    totalAmount: q.totalAmount,
    validUntil: q.validUntil ? q.validUntil.toISOString() : null,
    status: q.status,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Preventivi"
        description={
          <>
            <span className="font-semibold tabular-nums text-foreground">
              {formatEur(total)}
            </span>{" "}
            · {result.total} preventivi · da fatturare{" "}
            <span className="tabular-nums font-medium text-foreground">
              {formatEur(toInvoiceTotal)}
            </span>{" "}
            · fatturate{" "}
            <span className="tabular-nums font-medium text-foreground">
              {formatEur(invoicedTotal)}
            </span>
          </>
        }
        actions={
          <>
            {/* Libreria clausole: stesso gate di lettura di questa pagina. */}
            <Button asChild variant="outline">
              <Link href="/dashboard/preventivi/clausole">Clausole</Link>
            </Button>
            {manage ? (
              <QuoteCreateDialog
                clients={clients}
                users={users}
                currentUserName={actor.name}
                defaultTaxRate={defaultTaxRate}
                invoicingMode={settings.invoicingMode}
              />
            ) : null}
          </>
        }
      />

      <QuoteDataTable
        quotes={quotes}
        basePath={BASE_PATH}
        searchParams={{
          status: sp.status,
          search: sp.search,
          clientId: sp.clientId,
          sort: sp.sort,
          dir: sp.dir,
        }}
        sort={sort}
        dir={dir}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        search={sp.search ?? ""}
        status={sp.status ?? ""}
        statusOptions={statusOptions("quote")}
        clientId={sp.clientId ?? ""}
        clientOptions={clients.map((c) => ({ value: c.id, label: c.name }))}
        manage={manage}
      />
    </div>
  );
}
