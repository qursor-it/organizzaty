import { formatMoney } from "@/lib/money";

/**
 * Formattazione degli importi per la UI (V1 monovaluta: EUR).
 *
 * Prima di questo modulo ogni pagina si scriveva il suo helper `eur` con
 * `€ ${n.toFixed(2)}`: niente separatore delle migliaia. Qui la configurazione
 * Intl è una sola, condivisa con `money.ts` — dove è documentato sia perché il
 * simbolo va in testa ("€ 1.234,56"), sia perché il raggruppamento delle
 * migliaia deve essere esplicito (senza, Node e browser producono stringhe
 * diverse e React segnala un errore di hydration su ogni totale renderizzato
 * dal server).
 */
export function formatEur(amount: number): string {
  return formatMoney(amount);
}

/** Stesso formato senza decimali: nei KPI i centesimi sono solo rumore. */
export function formatEurCompact(amount: number): string {
  return formatMoney(amount, "it-IT", { minFractionDigits: 0, maxFractionDigits: 0 });
}

/** Abbreviazione con al massimo un decimale: "10,5k" resta leggibile, "10,0k" no. */
function abbreviato(amount: number): string {
  return formatMoney(amount, "it-IT", { minFractionDigits: 0, maxFractionDigits: 1 });
}

/**
 * Formato abbreviato per i tick degli assi: "€ 10,5k", "€ 1,2M".
 *
 * A sinistra di un grafico ci sono pochi pixel e l'importo per intero non ci
 * sta. Il segno va davanti al simbolo ("-€ 1,5k") come in `formatMoney`.
 */
export function formatEurShort(amount: number): string {
  const segno = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  if (abs >= 1_000_000) return `${segno}${abbreviato(abs / 1_000_000)}M`;
  if (abs >= 1_000) return `${segno}${abbreviato(abs / 1_000)}k`;
  return `${segno}${formatEurCompact(abs)}`;
}
