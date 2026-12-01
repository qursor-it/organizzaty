import { redirect } from "next/navigation";
import { CalendarRange, ScrollText, ShieldAlert, Sunrise, Users } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getCurrentUser } from "@/lib/auth";
import { addDaysToKey, dayKeyInTz } from "@/lib/datetime";
import { formatCount } from "@/lib/money";
import { canReadAudit } from "@/modules/audit/audit.permissions";
import { getAuditStats, listAuditLogs } from "@/modules/audit/audit.service";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  auditActionLabel,
  auditEntityLabel,
} from "@/modules/audit/audit.types";
import { listUserOptions } from "@/modules/users/user.service";
import { DataTablePagination } from "../_components/data-table-pagination";
import { FilterBar, FilterSearchInput, FilterSelect } from "../_components/filter-bar";
import { MetricCard } from "../_components/metric-card";
import { PageHeader } from "../_components/page-header";
import { AuditLogTable, type AuditEntryView } from "./audit-log-table";

const BASE_PATH = "/dashboard/audit";

/** Uno dei tagli offerti da DataTablePagination, altrimenti il selettore parte vuoto. */
const PAGE_SIZE = 30;

/**
 * Periodi pronti invece di due campi data: nell'audit si guarda quasi sempre
 * "cosa è successo di recente", e un intervallo da compilare a mano per quella
 * domanda è solo attrito. Il valore è il numero di giornate incluse, oggi
 * compreso; l'API resta libera di ricevere from/to espliciti.
 */
const PERIODI: { value: string; label: string; giorni: number }[] = [
  { value: "oggi", label: "Oggi", giorni: 1 },
  { value: "7g", label: "Ultimi 7 giorni", giorni: 7 },
  { value: "30g", label: "Ultimi 30 giorni", giorni: 30 },
  { value: "90g", label: "Ultimi 90 giorni", giorni: 90 },
];

/** Azioni in ordine alfabetico di etichetta: la tendina si scorre a occhio. */
const AZIONI_ORDINATE = [...AUDIT_ACTIONS].sort((a, b) =>
  auditActionLabel(a).localeCompare(auditActionLabel(b), "it"),
);

const ENTITA_ORDINATE = [...AUDIT_ENTITY_TYPES].sort((a, b) =>
  auditEntityLabel(a).localeCompare(auditEntityLabel(b), "it"),
);

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{
    search?: string;
    entityType?: string;
    action?: string;
    userId?: string;
    period?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canReadAudit(actor)) {
    return (
      <Alert variant="destructive">
        <ShieldAlert />
        <AlertTitle>Accesso negato</AlertTitle>
        <AlertDescription>
          L&apos;audit log è riservato a chi ha la lettura sul modulo (owner/admin).
        </AlertDescription>
      </Alert>
    );
  }

  const sp = await searchParams;
  const oggi = dayKeyInTz(new Date());
  const periodo = PERIODI.find((p) => p.value === sp.period);

  const filtri = {
    search: sp.search || undefined,
    entityType: sp.entityType || undefined,
    action: sp.action || undefined,
    userId: sp.userId || undefined,
    from: periodo ? addDaysToKey(oggi, -(periodo.giorni - 1)) : undefined,
  };
  const attivi = Object.values(filtri).some(Boolean);

  const [result, stats, users] = await Promise.all([
    listAuditLogs(actor, {
      ...filtri,
      page: sp.page,
      pageSize: sp.pageSize ?? String(PAGE_SIZE),
    }),
    getAuditStats(actor, filtri),
    listUserOptions(actor),
  ]);

  const entries: AuditEntryView[] = result.items.map((l) => ({
    ...l,
    createdAt: l.createdAt.toISOString(),
  }));
  const ambito = attivi ? "Sui filtri attivi" : "Su tutto il registro";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="Registro immutabile delle operazioni sensibili: chi ha fatto cosa, e cosa è cambiato."
      />

      {/* Due colonne già da telefono: sono quattro numeri corti, e impilarli
          spingerebbe il registro — cioè il contenuto della pagina — sotto uno
          schermo intero di card. */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MetricCard
          icon={ScrollText}
          label="Operazioni"
          value={formatCount(stats.total)}
          hint={ambito}
        />
        <MetricCard
          icon={Sunrise}
          label="Oggi"
          value={formatCount(stats.today)}
          hint="Dalla mezzanotte italiana"
        />
        <MetricCard
          icon={CalendarRange}
          label="Ultimi 7 giorni"
          value={formatCount(stats.last7Days)}
          hint="Oggi e i sei giorni precedenti"
        />
        <MetricCard
          icon={Users}
          label="Persone"
          value={formatCount(stats.actors)}
          hint="Escluse le azioni di sistema"
        />
      </div>

      <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
        <div className="border-b px-4 py-4">
          <FilterBar className="gap-2">
            <FilterSearchInput
              paramKey="search"
              value={sp.search ?? ""}
              placeholder="Cerca per persona, azione o ID…"
              aria-label="Cerca nell'audit log"
              className="h-9 w-full sm:w-72"
            />
            <FilterSelect
              paramKey="entityType"
              value={sp.entityType ?? ""}
              placeholder="Tutte le entità"
              options={ENTITA_ORDINATE.map((e) => ({ value: e, label: auditEntityLabel(e) }))}
              className="h-9 w-full sm:w-44"
              ariaLabel="Filtra per entità"
              contentClassName="max-h-72"
            />
            <FilterSelect
              paramKey="action"
              value={sp.action ?? ""}
              placeholder="Tutte le azioni"
              options={AZIONI_ORDINATE.map((a) => ({ value: a, label: auditActionLabel(a) }))}
              className="h-9 w-full sm:w-56"
              ariaLabel="Filtra per azione"
              contentClassName="max-h-72"
            />
            <FilterSelect
              paramKey="userId"
              value={sp.userId ?? ""}
              placeholder="Tutte le persone"
              options={users.map((u) => ({ value: u.id, label: u.name }))}
              className="h-9 w-full sm:w-44"
              ariaLabel="Filtra per persona"
              contentClassName="max-h-72"
            />
            <FilterSelect
              paramKey="period"
              value={sp.period ?? ""}
              placeholder="Sempre"
              options={PERIODI.map((p) => ({ value: p.value, label: p.label }))}
              className="h-9 w-full sm:w-40"
              ariaLabel="Filtra per periodo"
            />
            {attivi ? (
              <a
                href={BASE_PATH}
                className="self-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                Pulisci
              </a>
            ) : null}
          </FilterBar>
        </div>

        <AuditLogTable
          entries={entries}
          todayKey={oggi}
          yesterdayKey={addDaysToKey(oggi, -1)}
        />

        <div className="flex justify-end border-t px-4 py-4">
          <DataTablePagination
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
            basePath={BASE_PATH}
            searchParams={{
              search: sp.search,
              entityType: sp.entityType,
              action: sp.action,
              userId: sp.userId,
              period: sp.period,
              pageSize: sp.pageSize,
            }}
          />
        </div>
      </div>
    </div>
  );
}
