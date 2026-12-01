import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  Clock,
  FileWarning,
  Receipt,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { formatRome } from "@/lib/datetime";
import { getOverview } from "@/modules/dashboard/dashboard.service";
import { canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { getIssuedOrPaidTotal } from "@/modules/invoices/invoice.service";
import { canReadLeads } from "@/modules/leads/lead.permissions";
import { listLeads } from "@/modules/leads/lead.service";
import { canManageMoney } from "@/modules/money/money.permissions";
import { listAccounts } from "@/modules/money/money.service";
import { canReadNotes } from "@/modules/notes/note.permissions";
import { listNotes } from "@/modules/notes/note.service";
import { canReadQuotes } from "@/modules/quotes/quote.permissions";
import { getQuotesToInvoiceTotal } from "@/modules/quotes/quote.service";
import { canEditSettings } from "@/modules/settings/settings.permissions";
import { getSettings } from "@/modules/settings/settings.service";
import type { AppSettingsData } from "@/modules/settings/settings.types";
import { MetricCard } from "../_components/metric-card";
import {
  AccountAllocationChart,
  CashFlowChart,
  LeadFlowChart,
  ProjectsByStatusChart,
  SalesPipelineFunnel,
} from "./dashboard-charts";
import { RecentLeadsCard } from "./recent-leads-card";
import { RecentNotesCard } from "./recent-notes-card";
import { RevenueGoalCard } from "./revenue-goal-card";
import { StaleTasksCard } from "./stale-tasks-card";
import { formatMoney } from "@/lib/money";

export default async function OverviewPage() {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const manageMoney = canManageMoney(actor);
  const readNotes = canReadNotes(actor);
  const readLeads = canReadLeads(actor);
  const [o, settings, accounts, recentNotes, recentLeads] = await Promise.all([
    getOverview(actor),
    getSettings(),
    manageMoney ? listAccounts(actor) : Promise.resolve(null),
    readNotes ? listNotes(actor, { pageSize: 4 }) : Promise.resolve(null),
    readLeads ? listLeads(actor, { pageSize: 5 }) : Promise.resolve(null),
  ]);
  const activeAccounts = accounts?.filter((a) => a.isActive) ?? [];

  return (
    // Titolo e tab stanno nel layout, condivisi con la dashboard task.
    <div className="flex flex-col gap-8">
      {settings.revenueGoalEnabled && o.economics && canReadInvoices(actor) ? (
        <Suspense fallback={<RevenueGoalSkeleton />}>
          <RevenueGoalSection actor={actor} settings={settings} />
        </Suspense>
      ) : null}

      {o.economics ? (
        <section className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {o.economics.cashedIn !== null ? (
              <MetricCard
                icon={Banknote}
                label="Incassato"
                value={formatMoney(o.economics.cashedIn)}
                hint="Incassi registrati"
              />
            ) : null}
            {o.economics.outstanding !== null ? (
              <MetricCard
                icon={Clock}
                label="Da incassare"
                value={formatMoney(o.economics.outstanding)}
                hint="Fatture emesse non saldate"
              />
            ) : null}
            {o.economics.totalExpenses !== null ? (
              <MetricCard
                icon={Receipt}
                label="Spese"
                value={formatMoney(o.economics.totalExpenses)}
                hint="Uscite registrate"
              />
            ) : null}
            {o.economics.accountsBalance !== null ? (
              <MetricCard
                icon={Wallet}
                label="Saldo conti"
                value={formatMoney(o.economics.accountsBalance)}
                hint="Somma dei conti attivi"
              />
            ) : null}
          </div>
          {o.trend ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <CashFlowChart trend={o.trend} className="lg:col-span-2" />
              {manageMoney ? <AccountAllocationChart accounts={activeAccounts} /> : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="space-y-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
          {o.work.myOpenTasks !== null ? <StaleTasksCard mine={o.staleTasks.mine} all={o.staleTasks.all} /> : null}
          {o.work.projectsByStatus ? <ProjectsByStatusChart projectsByStatus={o.work.projectsByStatus} /> : null}
          {recentNotes ? (
            <RecentNotesCard
              notes={recentNotes.items.map((n) => ({
                id: n.id,
                title: n.title,
                updatedAt: n.updatedAt,
              }))}
            />
          ) : null}
        </div>
      </section>

      {o.pipeline ? (
        <section className="space-y-4">
          {o.leadFlow ? <LeadFlowChart leadFlow={o.leadFlow} /> : null}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)]">
            {o.leadFunnel ? <SalesPipelineFunnel leadFunnel={o.leadFunnel} /> : null}
            {recentLeads ? (
              <RecentLeadsCard
                leads={recentLeads.items.map((l) => ({
                  id: l.id,
                  companyName: l.companyName,
                  status: l.status,
                  createdAt: l.createdAt,
                }))}
              />
            ) : null}
            {o.pipeline.quotesSentValue !== null ? (
              <MetricCard
                icon={FileWarning}
                label="Preventivi inviati"
                value={formatMoney(o.pipeline.quotesSentValue)}
                hint="In attesa di risposta"
              />
            ) : null}
          </div>
        </section>
      ) : null}

      {o.counters ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Richiede attenzione</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            {o.counters.tasksDue !== null ? (
              <Counter
                icon={<CalendarClock className="h-4 w-4" />}
                label="Task in scadenza"
                value={o.counters.tasksDue}
                href="/dashboard/task"
              />
            ) : null}
            {o.counters.invoicesOverdue !== null ? (
              <Counter
                icon={<AlertTriangle className="h-4 w-4" />}
                label="Fatture scadute"
                value={o.counters.invoicesOverdue}
                href="/dashboard/fatture?status=issued"
              />
            ) : null}
            {o.counters.quotesExpiring !== null ? (
              <Counter
                icon={<Clock className="h-4 w-4" />}
                label="Preventivi in scadenza"
                value={o.counters.quotesExpiring}
                href="/dashboard/preventivi?status=sent"
              />
            ) : null}
            {o.counters.paymentsExpected !== null ? (
              <Counter
                icon={<Banknote className="h-4 w-4" />}
                label="Incassi attesi"
                value={o.counters.paymentsExpected}
                href="/dashboard/pagamenti"
              />
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

/**
 * Obiettivo di fatturato: fatturato reale (fatture emesse o pagate, no bozze
 * no annullate) più il da fatturare (preventivi accettati: smettono di contare
 * qui non appena il preventivo diventa fattura e passa a "invoiced"). Lo
 * stesso totale "da fatturare" della lista preventivi, senza filtri.
 * Due query in più oltre a getOverview/getSettings, in un componente a parte
 * così il resto della dashboard non le aspetta.
 */
async function RevenueGoalSection({
  actor,
  settings,
}: {
  actor: CurrentUser;
  settings: AppSettingsData;
}) {
  const [goalCurrent, goalPotential] = await Promise.all([
    getIssuedOrPaidTotal(actor),
    canReadQuotes(actor) ? getQuotesToInvoiceTotal(actor, {}) : Promise.resolve(0),
  ]);
  const goalDeadlineInput = settings.revenueGoalDeadline
    ? settings.revenueGoalDeadline.toISOString().slice(0, 10)
    : null;
  const deadlineLabel = settings.revenueGoalDeadline
    ? formatRome(settings.revenueGoalDeadline, {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : null;
  const daysRemaining = settings.revenueGoalDeadline
    ? Math.ceil(
        (settings.revenueGoalDeadline.getTime() - Date.now()) / 86_400_000,
      )
    : null;

  return (
    <RevenueGoalCard
      current={goalCurrent}
      potential={goalPotential}
      goalAmount={settings.revenueGoalAmount}
      goalDeadlineInput={goalDeadlineInput}
      deadlineLabel={deadlineLabel}
      daysRemaining={daysRemaining}
      canEdit={canEditSettings(actor)}
    />
  );
}

function RevenueGoalSkeleton() {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <Skeleton className="h-5 w-40" />
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-4 w-48" />
      </CardContent>
    </Card>
  );
}

function Counter({
  icon,
  label,
  value,
  href,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  href?: string;
}) {
  const base = "flex items-center gap-2 rounded-lg border px-3 py-2";
  const content = (
    <>
      {icon}
      <span className="text-sm">{label}</span>
      <Badge variant={value > 0 ? "default" : "secondary"}>{value}</Badge>
    </>
  );

  // Cliccabile solo quando c'è qualcosa da gestire (value > 0): porta alla
  // lista filtrata pertinente. A zero resta un riquadro statico.
  if (value > 0 && href) {
    return (
      <Link
        href={href}
        className={`${base} transition-colors hover:border-foreground/20 hover:bg-muted/50`}
      >
        {content}
      </Link>
    );
  }

  return <div className={base}>{content}</div>;
}
