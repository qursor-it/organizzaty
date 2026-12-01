import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, Lock } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getCurrentUser } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/permissions";
import { canUsePersonalFinance } from "@/modules/personal-finance/personal-finance.permissions";
import {
  ensurePersonalAccounts,
  getPersonalFinanceOverview,
} from "@/modules/personal-finance/personal-finance.service";
import { AccountsCard } from "./accounts-card";
import { ClientsDialog } from "./clients-dialog";
import { CompanyInvoicesCard } from "./company-invoices-card";
import { FinanceChart } from "./finance-chart";
import { InvoiceCreateDialog } from "./invoice-create-dialog";
import {
  InvoiceMobileCard,
  InvoiceRow,
  type PersonalInvoiceView,
} from "./invoice-row";
import { StatsOverview } from "./stats-overview";
import { TaxCard } from "./tax-card";
import { PageHeader } from "@/app/dashboard/_components/page-header";

const BASE_PATH = "/dashboard/finanza-personale";

/**
 * Pagina "Finanza personale": orchestrazione pura — auth, fetch dell'aggregato
 * per anno, serializzazione per i client component. Le sezioni vivono nei
 * rispettivi componenti (conti, stats, grafico, conto tasse, fatture).
 */
export default async function FinanzaPersonalePage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canUsePersonalFinance(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>
            La finanza personale è disattivata per il tuo utente.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const hasMoneyAccess = hasModuleAccess(actor, "money", "read");

  // I 2 conti personali sono sempre gli stessi: li crea il service alla prima visita.
  await ensurePersonalAccounts(actor);

  const sp = await searchParams;
  const overview = await getPersonalFinanceOverview(actor, sp);
  const { year, stats, rates } = overview;

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
  }).format(new Date());

  const invoices: PersonalInvoiceView[] = overview.invoices.map((i) => ({
    id: i.id,
    number: i.number,
    clientName: i.clientName,
    personalClientId: i.personalClientId,
    issueDate: i.issueDate.toISOString(),
    description: i.description,
    amount: i.amount,
    status: i.status,
    paidAt: i.paidAt ? i.paidAt.toISOString() : null,
    toAccountId: i.toAccountId,
    taxPercent: i.taxPercent,
    notes: i.notes,
  }));
  // Conti PERSONALI dell'utente (mai quelli aziendali, anche con accesso
  // money): sono le uniche opzioni per il conto di accredito di una fattura
  // personale. Default: il conto principale già scelto in AccountsCard.
  const personalAccounts = overview.accounts.pickable
    .filter((a) => a.ownerUserId === actor.id)
    .map((a) => ({ id: a.id, name: a.name }));
  const defaultAccountId = overview.accounts.personalMain?.id ?? "";
  const clients = overview.clients.map((c) => ({
    id: c.id,
    name: c.name,
    vatOrTaxCode: c.vatOrTaxCode,
    email: c.email,
  }));

  return (
    <div className="space-y-4 md:space-y-6">
      {/* ── Header: titolo privato + toolbar (anno, clienti, nuova fattura) ── */}
      <PageHeader
        title="Finanza personale"
        meta={
          <span
            className="inline-flex items-center gap-1 self-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
            title="Visibile solo a te: nessun altro utente, nemmeno owner/admin, può vedere questi dati."
          >
            <Lock className="size-3" aria-hidden />
            Solo tu
          </span>
        }
        description={
          <span className="hidden sm:inline">
            Fatture personali, incassi e conto tasse — separati dall&apos;azienda.
          </span>
        }
        actions={
          /* Su mobile la toolbar occupa una riga intera: "Crea nuova fattura personale" si
             allarga (azione primaria), "Clienti" resta solo icona. */
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <div className="flex shrink-0 items-center rounded-md border">
              <Link
                href={`${BASE_PATH}?year=${year - 1}`}
                aria-label="Anno precedente"
                className="flex h-9 w-9 items-center justify-center text-muted-foreground transition-colors hover:text-foreground sm:w-8"
              >
                <ChevronLeft className="h-4 w-4" />
              </Link>
              <span className="px-1 text-sm font-medium tabular-nums">{year}</span>
              <Link
                href={`${BASE_PATH}?year=${year + 1}`}
                aria-label="Anno successivo"
                className="flex h-9 w-9 items-center justify-center text-muted-foreground transition-colors hover:text-foreground sm:w-8"
              >
                <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
            <ClientsDialog clients={clients} />
            <InvoiceCreateDialog
              clients={clients}
              suggestedNumber={overview.suggestedNumber}
              defaultDate={today}
              accounts={personalAccounts}
              defaultAccountId={defaultAccountId}
              defaultTaxPercent={rates.personalTaxRate}
            />
          </div>
        }
      />

      {/* ── I tuoi conti (saldi compatti, matita per cambiare) ── */}
      <AccountsCard
        pickable={overview.accounts.pickable}
        personalMain={overview.accounts.personalMain}
        personalTax={overview.accounts.personalTax}
        companyMain={overview.accounts.companyMain}
        companyTax={overview.accounts.companyTax}
        hasMoneyAccess={hasMoneyAccess}
        companyIncomeEnabled={overview.companyIncomeEnabled}
      />

      {/* ── I 4 numeri dell'anno ── */}
      <StatsOverview year={year} stats={stats} />

      {/* ── Andamento incassi + conto tasse ── */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <FinanceChart year={year} monthly={overview.monthly} />
        </div>
        <TaxCard
          year={year}
          personalTaxRate={rates.personalTaxRate}
          companyTaxRate={rates.companyTaxRate}
          showCompanyRate={overview.companyIncomeEnabled}
          taxAccrued={stats.taxAccrued}
          taxPaid={stats.taxPaid}
          taxDue={stats.taxDue}
          payments={overview.taxPayments.map((p) => ({
            id: p.id,
            amount: p.amount,
            paidAt: p.paidAt.toISOString(),
            note: p.note,
          }))}
          defaultDate={today}
          taxAccount={
            overview.accounts.personalTax
              ? {
                  name: overview.accounts.personalTax.name,
                  balance: overview.accounts.personalTax.balance,
                }
              : null
          }
        />
      </div>

      {/* ── Fatture personali dell'anno ── */}
      <Card>
        <CardHeader>
          <CardTitle>Fatture personali {year}</CardTitle>
          <CardDescription>
            {invoices.length === 0
              ? "Nessuna fattura quest'anno."
              : `${invoices.length} fatture emesse.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {invoices.length > 0 ? (
            <>
              {/* Desktop: tabella. */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Numero</TableHead>
                      <TableHead>Data</TableHead>
                      <TableHead>Cliente</TableHead>
                      <TableHead>Descrizione</TableHead>
                      <TableHead className="text-right">Importo</TableHead>
                      <TableHead>Stato</TableHead>
                      <TableHead className="text-right">Azioni</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {invoices.map((inv) => (
                      <InvoiceRow
                        key={inv.id}
                        invoice={inv}
                        clients={clients}
                        defaultDate={today}
                        accounts={personalAccounts}
                        defaultAccountId={defaultAccountId}
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
              {/* Mobile: lista di card con le stesse azioni. */}
              <div className="space-y-2 md:hidden">
                {invoices.map((inv) => (
                  <InvoiceMobileCard
                    key={inv.id}
                    invoice={inv}
                    clients={clients}
                    defaultDate={today}
                    accounts={personalAccounts}
                    defaultAccountId={defaultAccountId}
                  />
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Crea la prima con «Crea nuova fattura personale»: bastano numero, cliente,
              descrizione e importo.
            </p>
          )}
        </CardContent>
      </Card>

      {/* ── Fatture aziendali incassate da me (read-only), solo con accesso ai soldi ── */}
      {/* In modalità azienda le fatture non sono della persona: niente incassi aziendali. */}
      {hasMoneyAccess && overview.companyIncomeEnabled ? (
        <CompanyInvoicesCard
          year={year}
          payments={overview.companyPayments}
          hasCompanyAccount={overview.accounts.companyMain !== null}
        />
      ) : null}
    </div>
  );
}
