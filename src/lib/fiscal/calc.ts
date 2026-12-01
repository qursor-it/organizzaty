import { percentOf, roundMoney } from "@/lib/money";
import type { DocumentTotals, DocumentTotalsInput } from "./types";

/**
 * Calcola i totali di un documento (preventivo/fattura) in base al regime
 * fiscale dell'emittente. Logica completa in docs/roadmap/v1/done/21-fiscalita.md.
 *
 * Ordinario:    base IVA = (imponibile - sconto + contributo); totale = base + IVA (+ bollo se applicata)
 * Forfettario:  IVA = 0; totale = imponibile - sconto + contributo + marca da bollo (se applicata)
 */
export function computeDocumentTotals(
  input: DocumentTotalsInput,
): DocumentTotals {
  const subtotalAmount = roundMoney(input.subtotalAmount);
  const discountAmount = roundMoney(input.discountAmount ?? 0);
  const contributoPrevidenzialeRate = input.contributoPrevidenzialeRate ?? 0;
  const forfettario = input.issuerTaxRegime === "forfettario";
  const taxRate = forfettario ? 0 : (input.taxRate ?? 0);
  const marcaDaBolloApplied = input.marcaDaBolloApplied ?? false;
  const marcaDaBolloAmount = marcaDaBolloApplied
    ? roundMoney(input.marcaDaBolloAmount ?? 2)
    : 0;

  const taxableBeforeContribution = roundMoney(subtotalAmount - discountAmount);
  const contributoPrevidenzialeAmount = percentOf(
    taxableBeforeContribution,
    contributoPrevidenzialeRate,
  );
  const taxableBase = roundMoney(
    taxableBeforeContribution + contributoPrevidenzialeAmount,
  );
  const taxAmount = forfettario ? 0 : percentOf(taxableBase, taxRate);

  const totalAmount = roundMoney(taxableBase + taxAmount + marcaDaBolloAmount);

  return {
    subtotalAmount,
    discountAmount,
    taxableBeforeContribution,
    contributoPrevidenzialeRate,
    contributoPrevidenzialeAmount,
    taxableBase,
    taxRate,
    taxAmount,
    marcaDaBolloApplied,
    marcaDaBolloAmount,
    totalAmount,
  };
}

/**
 * Aliquota IVA di un documento (preventivo/fattura). Regola unica condivisa da
 * quote.service, invoice.service e dalla UI che precompila il campo "IVA %":
 * un emittente forfettario non applica MAI IVA (anche se ne arriva una in
 * input), altrimenti vale quella richiesta o — se assente — il default
 * configurato nelle impostazioni.
 *
 * Passando solo `settingsDefault` (senza `requested`) si ottiene il valore da
 * mostrare come default in un nuovo documento.
 */
export function resolveTaxRate({
  forfettario,
  requested,
  settingsDefault,
}: {
  forfettario: boolean;
  requested?: number | null;
  settingsDefault: number;
}): number {
  if (forfettario) return 0;
  return requested ?? settingsDefault;
}

/**
 * Suggerisce (non forza) la marca da bollo: documenti senza IVA sopra la soglia
 * (default €77,47). La decisione finale è dell'utente.
 */
export function suggestMarcaDaBollo(
  taxAmount: number,
  taxableAmount: number,
  threshold = 77.47,
): boolean {
  return taxAmount === 0 && taxableAmount > threshold;
}
