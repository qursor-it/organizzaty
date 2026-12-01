/**
 * Lettura dei campi numerici dei form della piattaforma. In un file a parte perche' un file
 * "use server" puo' esportare solo azioni.
 */

/** Numero decimale scritto all'italiana o all'inglese ("12,50" o "12.5"), con al piu' `decimals` cifre; vuoto = `null`. */
export function decimalField(value: string, decimals: number, label: string): number | null {
  const raw = value.trim().replace(",", ".");
  if (raw === "") return null;
  const re = decimals === 0 ? /^\d{1,9}$/ : new RegExp(String.raw`^\d{1,9}(\.\d{1,${decimals}})?$`);
  if (!re.test(raw)) throw new Error(`${label}: numero non valido`);
  return Number(raw);
}
