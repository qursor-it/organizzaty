import { roundMoney } from "@/lib/money";
import { occurrencesInRange } from "@/modules/fixed-costs/fixed-cost.calc";
import type {
  DatedAmount,
  ForecastInputs,
  ForecastMonth,
  ForecastOptions,
  ForecastResult,
  RecurringAmountInput,
} from "./forecast.types";

function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Indice del bucket (0..months-1) per una data. Le date passate (o nulle)
 * confluiscono nel mese 0; quelle oltre l'orizzonte sono escluse (-1).
 *
 * Componenti UTC (non locali): le date di fatture/pagamenti/preventivi sono
 * salvate in UTC (regola 6) e le occorrenze di costi fissi/incassi ricorrenti
 * sono espanse in UTC (vedi occurrencesInRange) — usare i getter locali qui
 * disallineerebbe i bucket di un mese vicino ai bordi su un server non-UTC.
 */
function bucketIndex(date: Date | null, start: Date, months: number): number {
  if (!date) return 0;
  const diff =
    (date.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    (date.getUTCMonth() - start.getUTCMonth());
  if (diff < 0) return 0;
  if (diff >= months) return -1;
  return diff;
}

function sumInto(buckets: number[], items: DatedAmount[], start: Date) {
  for (const it of items) {
    const idx = bucketIndex(it.date, start, buckets.length);
    if (idx >= 0) buckets[idx] += it.amount;
  }
}

/**
 * Espande costi fissi/incassi ricorrenti sulle occorrenze reali (una per
 * ricorrenza, nel mese in cui scadono) invece di spalmarne l'importo in modo
 * lineare su ogni mese — coerente con la roadmap ("espansi mese per mese in
 * base alla ricorrenza") e con quanto un vero costo/incasso ricorrente pesa
 * sulla cassa nel mese in cui si verifica davvero.
 */
function sumRecurringInto(
  buckets: number[],
  items: RecurringAmountInput[],
  start: Date,
) {
  const rangeEnd = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + buckets.length, 1),
  );
  for (const item of items) {
    for (const occurrence of occurrencesInRange(item, start, rangeEnd)) {
      const idx = bucketIndex(occurrence, start, buckets.length);
      if (idx >= 0) buckets[idx] += item.amount;
    }
  }
}

/** Calcolo previsionale puro (testabile senza DB). */
export function computeForecast(
  inputs: ForecastInputs,
  options: ForecastOptions,
  now: Date = new Date(),
): ForecastResult {
  const months = Math.max(1, Math.min(60, options.months));
  // Il mese di partenza è quello "di oggi" in ora locale (business in
  // Europe/Rome), ma il suo confine è normalizzato a mezzanotte UTC: così
  // resta nello stesso dominio delle date reali (sempre UTC, regola 6) usate
  // da bucketIndex/occurrencesInRange, indipendentemente dal timezone del
  // server che esegue il calcolo.
  const start = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));

  const inflows = new Array(months).fill(0);
  const outflows = new Array(months).fill(0);

  if (options.includeInvoices && options.includeExpectedPayments) {
    // Anti-doppio conteggio: un pagamento expected collegato a una fattura
    // rappresenta la stessa quota di incasso. Se entrambe le sorgenti sono
    // incluse, conta il pagamento e sottrae la quota coperta dal residuo
    // fattura (vedi roadmap prospettive-soldi, sezione "Anti-doppio conteggio").
    const linkedByInvoice = new Map<string, number>();
    for (const p of inputs.expectedPayments) {
      if (!p.invoiceId) continue;
      linkedByInvoice.set(p.invoiceId, (linkedByInvoice.get(p.invoiceId) ?? 0) + p.amount);
    }
    const invoices = inputs.invoices.map((inv) => ({
      ...inv,
      amount: Math.max(0, inv.amount - (linkedByInvoice.get(inv.id) ?? 0)),
    }));
    sumInto(inflows, invoices, start);
    sumInto(inflows, inputs.expectedPayments, start);
  } else {
    if (options.includeInvoices) sumInto(inflows, inputs.invoices, start);
    if (options.includeExpectedPayments) sumInto(inflows, inputs.expectedPayments, start);
  }
  if (options.includeOpenQuotes) sumInto(inflows, inputs.openQuotes, start);

  if (options.includeFixedCosts) sumRecurringInto(outflows, inputs.fixedCosts, start);
  if (options.includeRecurringIncomes) sumRecurringInto(inflows, inputs.recurringIncomes, start);

  const result: ForecastMonth[] = [];
  let balance = inputs.startingBalance;
  for (let i = 0; i < months; i++) {
    const startBalance = roundMoney(balance);
    const inflow = roundMoney(inflows[i]);
    const outflow = roundMoney(outflows[i]);
    const endBalance = roundMoney(startBalance + inflow - outflow);
    balance = endBalance;
    result.push({
      month: monthKey(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1))),
      startBalance,
      inflows: inflow,
      outflows: outflow,
      endBalance,
      negative: endBalance < 0,
    });
  }

  return { startingBalance: roundMoney(inputs.startingBalance), months: result };
}
