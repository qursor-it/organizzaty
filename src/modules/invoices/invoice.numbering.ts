import type { InvoicingMode } from "@/generated/prisma/client";

/**
 * Numerazione delle fatture. Formato: {prefisso}-{anno}-{sequenza a 3 cifre},
 * es. MR-2026-001. Le due numerazioni non si mescolano mai:
 *  - modalità `professionista`: una per persona (contatore e prefisso sulla Membership);
 *  - modalità `azienda`: una per azienda (contatore su OrganizationSettings).
 * Ogni fattura ricorda a quale appartiene (`Invoice.numberingScope`).
 * Questo file è puro: la riserva del numero sta nei repository, dentro la
 * transazione della fattura.
 */

/** Ambito di numerazione delle fatture emesse dall'azienda. Mai l'id di una persona. */
export const ORGANIZATION_NUMBERING_SCOPE = "organization";

export interface ReservedSequence {
  /** Prefisso scelto da chi possiede il contatore; vuoto o assente vale "FT". */
  prefix: string | null;
  year: number;
  /** Il numero appena riservato, non il prossimo. */
  sequence: number;
}

/** Anno della numerazione: quello del server, come sempre (resta l'anno solare). */
export function invoiceYear(now: Date = new Date()): number {
  return now.getFullYear();
}

/** Inizio dell'anno di numerazione, per contare le fatture create in un anno. */
export function invoiceYearStart(year: number): Date {
  return new Date(year, 0, 1);
}

export function formatInvoiceNumber({ prefix, year, sequence }: ReservedSequence): string {
  const p = (prefix ?? "FT").trim() || "FT";
  return `${p}-${year}-${sequence.toString().padStart(3, "0")}`;
}

export function numberingScopeFor(mode: InvoicingMode, issuedByUserId: string): string {
  return mode === "azienda" ? ORGANIZATION_NUMBERING_SCOPE : issuedByUserId;
}
