import type { FixedCostFrequency } from "@/generated/prisma/client";
import { roundMoney } from "@/lib/money";

const MONTHS_PER_PERIOD: Record<FixedCostFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

function dateOnlyUtc(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function addMonthsUtc(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const candidate = new Date(Date.UTC(year, month, day));
  const expectedMonth = ((month % 12) + 12) % 12;

  if (candidate.getUTCMonth() !== expectedMonth) {
    return new Date(Date.UTC(year, month + 1, 0));
  }

  return candidate;
}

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

/** Vero se il costo è attivo nel mese indicato (rispetta start/end date). */
export function isActiveInMonth(
  cost: { startDate: Date | null; endDate: Date | null },
  monthEnd: Date,
  monthStart: Date,
): boolean {
  if (cost.startDate && cost.startDate > monthEnd) return false;
  if (cost.endDate && cost.endDate < monthStart) return false;
  return true;
}

/**
 * Data della prossima ricorrenza a partire da startDate e frequenza.
 * Ritorna null se manca startDate o se la prossima ricorrenza supera endDate.
 */
export function nextOccurrence(
  cost: {
    startDate: Date | null;
    endDate: Date | null;
    frequency: FixedCostFrequency;
  },
  reference: Date = new Date(),
): Date | null {
  if (!cost.startDate) return null;

  const step = MONTHS_PER_PERIOD[cost.frequency];
  const ref = dateOnlyUtc(reference);
  let occurrence = dateOnlyUtc(cost.startDate);

  while (occurrence < ref) {
    occurrence = addMonthsUtc(occurrence, step);
  }

  if (cost.endDate && occurrence > dateOnlyUtc(cost.endDate)) return null;
  return occurrence;
}

/**
 * Occorrenze di una ricorrenza (costo fisso o incasso ricorrente) comprese in
 * [rangeStart, rangeEnd), per espanderla mese per mese in un forecast invece
 * di spalmarne l'importo in modo lineare. Senza startDate si assume che la
 * cadenza parta da rangeStart (nessuna data nota da cui ancorare la fase).
 */
export function occurrencesInRange(
  item: {
    startDate: Date | null;
    endDate: Date | null;
    frequency: FixedCostFrequency;
  },
  rangeStart: Date,
  rangeEnd: Date,
): Date[] {
  const step = MONTHS_PER_PERIOD[item.frequency];
  const end = item.endDate ? dateOnlyUtc(item.endDate) : null;
  const rStart = dateOnlyUtc(rangeStart);
  const rEnd = dateOnlyUtc(rangeEnd);

  let occurrence = dateOnlyUtc(item.startDate ?? rangeStart);
  while (occurrence < rStart) {
    occurrence = addMonthsUtc(occurrence, step);
  }

  const occurrences: Date[] = [];
  while (occurrence < rEnd) {
    if (end && occurrence > end) break;
    occurrences.push(occurrence);
    occurrence = addMonthsUtc(occurrence, step);
  }
  return occurrences;
}

/** Ricorrenze scadute da materializzare come Expense fino alla reference. */
export function dueOccurrences(
  cost: {
    startDate: Date | null;
    endDate: Date | null;
    lastGeneratedExpenseDate: Date | null;
    frequency: FixedCostFrequency;
  },
  reference: Date = new Date(),
): Date[] {
  if (!cost.startDate) return [];

  const step = MONTHS_PER_PERIOD[cost.frequency];
  const ref = dateOnlyUtc(reference);
  const end = cost.endDate ? dateOnlyUtc(cost.endDate) : null;
  const lastGenerated = cost.lastGeneratedExpenseDate
    ? dateOnlyUtc(cost.lastGeneratedExpenseDate)
    : null;
  const occurrences: Date[] = [];

  let occurrence = dateOnlyUtc(cost.startDate);
  while (lastGenerated && occurrence <= lastGenerated) {
    occurrence = addMonthsUtc(occurrence, step);
  }

  while (occurrence <= ref) {
    if (end && occurrence > end) break;
    occurrences.push(occurrence);
    occurrence = addMonthsUtc(occurrence, step);
  }

  return occurrences;
}
