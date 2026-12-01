import { Repeat } from "lucide-react";
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import type { CurrentUser } from "@/lib/auth";
import { formatEur } from "@/lib/format";
import { statusLabel } from "@/lib/status-badge";
import { monthlyAmount } from "@/modules/recurring-incomes/recurring-income.calc";
import { listRecurringIncomes } from "@/modules/recurring-incomes/recurring-income.service";
import type { RecurringIncomeData } from "@/modules/recurring-incomes/recurring-income.types";
import { SectionCard, SectionLink } from "../../_components/section-card";

/** Righe mostrate in card: oltre si va alla lista modulo filtrata sul cliente. */
const MAX_ROWS = 5;

function RecurringIncomeRow({ income }: { income: RecurringIncomeData }) {
  return (
    <div className="flex items-center gap-3 px-2 py-2">
      <span className="min-w-0 flex-1 truncate text-sm">{income.name}</span>
      {income.isActive ? null : (
        <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
          Inattivo
        </span>
      )}
      <span className="shrink-0 text-sm font-medium tabular-nums">
        {formatEur(income.amount)}
        <span className="font-normal text-muted-foreground">
          {" / "}
          {statusLabel("frequency", income.frequency).toLowerCase()}
        </span>
      </span>
    </div>
  );
}

/**
 * Incassi ricorrenti collegati al cliente. Il modulo non ha un livello di sola
 * lettura: la pagina monta la card solo per chi può gestirli, e se la lista non
 * arriva la card sparisce come le altre card economiche.
 */
export async function ClientRecurringIncomesCard({
  actor,
  clientId,
}: {
  actor: CurrentUser;
  clientId: string;
}) {
  const incomes = await listRecurringIncomes(actor, { clientId, pageSize: 50 }).catch(
    () => null,
  );
  if (!incomes) return null;

  // Stima sulle voci caricate: un cliente con più di 50 incassi ricorrenti non
  // è un caso reale, e la lista completa resta a un click.
  const monthly = incomes.items
    .filter((i) => i.isActive)
    .reduce((sum, i) => sum + monthlyAmount(i.amount, i.frequency), 0);

  return (
    <SectionCard
      id="incassi-ricorrenti"
      title="Incassi ricorrenti"
      icon={Repeat}
      count={incomes.total}
      action={
        <SectionLink
          href={`/dashboard/incassi-ricorrenti?clientId=${clientId}`}
          label="Tutti"
        />
      }
    >
      {incomes.items.length === 0 ? (
        <EmptyState
          title="Nessun incasso ricorrente"
          hint="Collega un incasso a questo cliente dalla pagina Incassi ricorrenti."
        />
      ) : (
        <>
          <div className="-mx-2 divide-y">
            {incomes.items.slice(0, MAX_ROWS).map((i) => (
              <RecurringIncomeRow key={i.id} income={i} />
            ))}
          </div>
          <p
            className="mt-3 flex justify-between border-t pt-3 text-sm text-muted-foreground"
            data-testid="recurring-monthly-total"
          >
            <span>Stima mensile attiva</span>
            <span className="font-medium text-foreground tabular-nums">
              {formatEur(monthly)}
            </span>
          </p>
        </>
      )}
    </SectionCard>
  );
}
