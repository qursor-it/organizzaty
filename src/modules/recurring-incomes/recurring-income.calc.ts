import type { FixedCostFrequency } from "@/generated/prisma/client";
import { roundMoney } from "@/lib/money";

const MONTHS_PER_PERIOD: Record<FixedCostFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

/** Importo normalizzato su base mensile (per confronto/forecast). */
export function monthlyAmount(
  amount: number,
  frequency: FixedCostFrequency,
): number {
  return roundMoney(amount / MONTHS_PER_PERIOD[frequency]);
}

/** Importo normalizzato su base annuale. */
export function annualAmount(
  amount: number,
  frequency: FixedCostFrequency,
): number {
  return roundMoney((amount * 12) / MONTHS_PER_PERIOD[frequency]);
}

/** Vero se l'incasso è attivo nel mese indicato (rispetta start/end date). */
export function isActiveInMonth(
  income: { startDate: Date | null; endDate: Date | null },
  monthEnd: Date,
  monthStart: Date,
): boolean {
  if (income.startDate && income.startDate > monthEnd) return false;
  if (income.endDate && income.endDate < monthStart) return false;
  return true;
}

/**
 * Somma mesi in UTC (le date sono salvate in UTC, regola 6): addMonths di
 * date-fns lavora in ora locale e attraversando il cambio ora legale la
 * ricorrenza slittava al giorno UTC precedente. Clampa al fine mese come
 * date-fns (31 gen + 1 mese = 28/29 feb).
 */
function addMonthsUtc(date: Date, months: number): Date {
  const targetMonth = date.getUTCMonth() + months;
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), targetMonth + 1, 0),
  ).getUTCDate();
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      targetMonth,
      Math.min(date.getUTCDate(), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

/**
 * Data della prossima ricorrenza a partire da startDate e periodicità.
 * Avanza per multipli del periodo finché non raggiunge una data >= reference.
 * Ritorna null se manca startDate o se la prossima cadenza supera endDate.
 */
export function nextOccurrence(
  income: {
    startDate: Date | null;
    endDate: Date | null;
    frequency: FixedCostFrequency;
  },
  reference: Date = new Date(),
): Date | null {
  if (!income.startDate) return null;
  const step = MONTHS_PER_PERIOD[income.frequency];

  // Normalizza il reference all'inizio del giorno UTC per non "saltare" l'odierna.
  const ref = new Date(reference);
  ref.setUTCHours(0, 0, 0, 0);

  // Multipli dal startDate (non somma iterativa) per non accumulare il clamp
  // di fine mese: 31 gen + 3 mesi = 30 apr, non 28 feb → 28 mar → 28 apr.
  let months = 0;
  let occ = new Date(income.startDate);
  while (occ < ref) {
    months += step;
    occ = addMonthsUtc(income.startDate, months);
  }
  if (income.endDate && occ > income.endDate) return null;
  return occ;
}
