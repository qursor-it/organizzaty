import type { InvoiceStatus, PaymentStatus } from "@/generated/prisma/client";
import { deadlineOf, giorni, type Deadline, type DeadlineCopy } from "@/lib/deadline";

/**
 * Logica pura della scheda fattura: quanto è incassato, quanto manca, quanto
 * è già atteso, e la scadenza. Niente React e niente DB, così si prova da sola.
 */

/** Una fattura pagata o annullata non ha più una scadenza da ricordare. */
const CLOSED: ReadonlySet<InvoiceStatus> = new Set(["paid", "cancelled"]);

export function invoiceDue(
  dueDate: Date | null,
  status: InvoiceStatus,
  now: Date = new Date(),
): Deadline {
  return deadlineOf(dueDate, CLOSED.has(status), now);
}

export const INVOICE_DUE_COPY: DeadlineCopy = {
  overdue: (days) => `scaduta da ${giorni(days)}`,
  today: "scade oggi",
  upcoming: (days) => `scade tra ${giorni(days)}`,
};

export interface InvoiceCollection {
  total: number;
  /** Incassato: il `paidAmount` della fattura, che il service ricava dagli incassi ricevuti. */
  received: number;
  /** Ancora da incassare, mai sotto zero. */
  residual: number;
  /** Incassi attesi, entro il residuo (un atteso oltre il totale non allunga la barra). */
  expected: number;
  receivedPercent: number;
  expectedPercent: number;
}

/**
 * Stato dell'incasso per il pannello e la barra: le percentuali sono sul
 * totale e sommano al più 100.
 */
export function invoiceCollection(
  invoice: { totalAmount: number; paidAmount: number },
  payments: { status: PaymentStatus; amount: number }[],
): InvoiceCollection {
  const total = invoice.totalAmount;
  const received = invoice.paidAmount;
  const residual = Math.max(0, total - received);
  const expectedRaw = payments
    .filter((p) => p.status === "expected")
    .reduce((sum, p) => sum + p.amount, 0);
  const expected = Math.min(expectedRaw, residual);
  const percent = (part: number) => (total > 0 ? Math.min(100, (part / total) * 100) : 0);
  const receivedPercent = percent(received);
  return {
    total,
    received,
    residual,
    expected,
    receivedPercent,
    expectedPercent: Math.min(percent(expected), 100 - receivedPercent),
  };
}

/**
 * Quali comandi d'incasso offrire. «Segna come pagata» registra un incasso
 * pari al TOTALE: dopo un acconto conterebbe due volte l'importo già
 * incassato, quindi c'è solo finché non è entrato niente. Da lì in poi si
 * registra il residuo, e la fattura diventa «Pagata» quando lo raggiunge.
 */
export function invoiceCollectActions(
  status: InvoiceStatus,
  collection: Pick<InvoiceCollection, "received" | "residual">,
): { canRegister: boolean; canMarkPaid: boolean } {
  const open = status !== "paid" && status !== "cancelled" && collection.residual > 0;
  return {
    canRegister: open,
    canMarkPaid:
      open &&
      collection.received === 0 &&
      (status === "issued" || status === "overdue" || status === "partially_paid"),
  };
}

export type CollectionHeadline =
  | { kind: "open"; amount: number }
  | { kind: "settled"; amount: number }
  | { kind: "marked-paid"; amount: number; received: number };

/**
 * Il numero grande del pannello. Una fattura si può segnare «Pagata» anche
 * senza registrare incassi (dal select di stato, o da «Segna come pagata»
 * senza pagamento automatico): lì il pagato resta sotto il totale, ma non c'è
 * niente «da incassare» — lo dice lo stato, e il pannello non lo contraddice.
 */
export function collectionHeadline(
  status: InvoiceStatus,
  collection: Pick<InvoiceCollection, "total" | "received" | "residual">,
): CollectionHeadline {
  if (collection.residual <= 0) return { kind: "settled", amount: collection.total };
  if (status === "paid") {
    return { kind: "marked-paid", amount: collection.total, received: collection.received };
  }
  return { kind: "open", amount: collection.residual };
}
