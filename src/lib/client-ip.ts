import { headers } from "next/headers";

/**
 * L'IP del chiamante per i limiti di frequenza: il primo di `x-forwarded-for`, poi `x-real-ip`, altrimenti
 * "unknown". L'intestazione la imposta il client, quindi e' spoofabile: i limiti per IP sono una difesa in
 * piu', quelli per email o per indirizzo sono i veri.
 */
export async function clientIpFromHeaders(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return h.get("x-real-ip") ?? "unknown";
}
