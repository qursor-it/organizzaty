/**
 * Eventi `window` della scheda fattura: i comandi che vivono in punti diversi
 * (kebab, card Righe e Dettagli) aprono lo stesso dialog di modifica senza
 * passarsi uno stato attraverso mezza pagina, come nella pagina progetto.
 */

/** Apre il dialog «Modifica fattura». */
export const INVOICE_EDIT_OPEN = "invoice:edit-open";
