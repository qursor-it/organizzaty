/**
 * Utility per gli importi monetari (V1 monovaluta: EUR).
 *
 * Gli importi sono numeri in unità di valuta (es. 12.34 = 12 euro 34 cent).
 * Tutti i calcoli vanno arrotondati a 2 decimali per evitare derive dei float.
 */

export const DEFAULT_CURRENCY = "EUR";

/** Arrotonda a 2 decimali (centesimi), half-up, neutralizzando l'errore float. */
export function roundMoney(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/** Somma una lista di importi arrotondando il risultato. */
export function sumMoney(amounts: number[]): number {
  return roundMoney(amounts.reduce((acc, n) => acc + n, 0));
}

/** Applica una percentuale (es. IVA 22 → 0.22 del valore) arrotondando. */
export function percentOf(amount: number, ratePercent: number): number {
  return roundMoney((amount * ratePercent) / 100);
}

/** Spazio unificatore fra simbolo e cifre: la valuta non va mai a capo da sola. */
const NBSP = "\u00a0";

export interface FormatMoneyOptions {
  /** Codice ISO della valuta. V1 è monovaluta, ma il campo esiste ovunque. */
  currency?: string;
  /** Decimali minimi (default 2). */
  minFractionDigits?: number;
  /** Decimali massimi (default 2). */
  maxFractionDigits?: number;
}

const formatters = new Map<string, Intl.NumberFormat>();

/**
 * `useGrouping: "always"` non è un vezzo estetico: per l'italiano il default
 * ("auto", cioè min2) non separa le migliaia sotto le cinque cifre, e Node e
 * i browser non lo applicano allo stesso modo. Un importo a quattro cifre
 * usciva "9363,00" dal server e "9.363,00" dal client, e React segnalava
 * un errore di hydration su ogni pagina che mostra un totale renderizzato dal
 * server. Con il raggruppamento sempre attivo il risultato è lo stesso
 * ovunque.
 */
function currencyFormatter(
  locale: string,
  currency: string,
  minFractionDigits: number,
  maxFractionDigits: number,
): Intl.NumberFormat {
  const key = `${locale}|${currency}|${minFractionDigits}|${maxFractionDigits}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      useGrouping: "always",
      minimumFractionDigits: minFractionDigits,
      maximumFractionDigits: maxFractionDigits,
    });
    formatters.set(key, formatter);
  }
  return formatter;
}

/**
 * Formatta un importo con il simbolo davanti: "€ 1.234,56".
 *
 * Intl per l'italiano mette il simbolo in coda ("1.234,56 €"), ma tutta la UI
 * di HUB — e il mockup approvato della pagina cliente — lo vuole in testa.
 * Invece di concatenare "€" a mano si riordinano le parti di `formatToParts`:
 * il simbolo lo sceglie comunque Intl, quindi la regola vale per qualunque
 * `currency` e non solo per l'euro.
 *
 * Il segno resta davanti al simbolo ("-€ 2.500,00"): è l'ordine che già usavano
 * le etichette dei grafici, e tiene il meno all'inizio della colonna.
 */
export function formatMoney(
  amount: number,
  locale = "it-IT",
  options: FormatMoneyOptions = {},
): string {
  const {
    currency = DEFAULT_CURRENCY,
    minFractionDigits = 2,
    maxFractionDigits = 2,
  } = options;
  const parts = currencyFormatter(
    locale,
    currency,
    minFractionDigits,
    maxFractionDigits,
  ).formatToParts(amount);

  let segno = "";
  let simbolo = "";
  const cifre: string[] = [];
  for (const part of parts) {
    if (part.type === "currency") simbolo = part.value;
    else if (part.type === "minusSign" || part.type === "plusSign") segno = part.value;
    // I `literal` di un formato numerico sono solo spaziatura fra cifre e
    // simbolo: rimessi in fila darebbero uno spazio penzolante.
    else if (part.type !== "literal" || part.value.trim() !== "") cifre.push(part.value);
  }
  return `${segno}${simbolo}${NBSP}${cifre.join("")}`;
}

/**
 * Formatta un numero non monetario (conteggi, quantità) con lo stesso
 * raggruppamento esplicito di `formatMoney`, e per la stessa ragione: senza
 * `useGrouping: "always"` un conteggio a quattro cifre renderizzato dal server
 * non coincide con quello prodotto dal browser.
 */
export function formatCount(value: number, locale = "it-IT"): string {
  return new Intl.NumberFormat(locale, { useGrouping: "always" }).format(value);
}
