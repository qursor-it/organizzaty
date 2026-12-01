/**
 * Campi dell'accantonamento tasse (vedi `TaxSetAsideFields`) letti da un
 * FormData, così come arrivano: la validazione è dello schema Zod del service.
 */
export function readTaxSetAside(formData: FormData) {
  return {
    taxPercent: String(formData.get("taxPercent") ?? ""),
    taxAccountId: String(formData.get("taxAccountId") ?? ""),
    includeMarcaDaBollo: formData.get("includeMarcaDaBollo") === "1",
  };
}
