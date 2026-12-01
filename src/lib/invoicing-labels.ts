import type { InvoicingMode } from "@/generated/prisma/client";

/**
 * In modalità azienda l'emittente è l'azienda: la persona scelta nel form è la
 * responsabile del documento. Nei preventivi firma lei, per conto dell'azienda.
 */
export function issuerFieldLabel(mode: InvoicingMode): string {
  return mode === "azienda" ? "Responsabile" : "Emittente";
}
