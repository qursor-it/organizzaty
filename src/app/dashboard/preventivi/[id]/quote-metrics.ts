import type { QuoteStatus } from "@/generated/prisma/client";
import { deadlineOf, giorni, type Deadline, type DeadlineCopy } from "@/lib/deadline";
import type { Tone } from "@/lib/status-badge";

/**
 * Logica pura della scheda preventivo: validità, percorso di stato, prossimo
 * passo e giornate. Niente React e niente DB, così si prova da sola.
 */

/** Solo un preventivo ancora in attesa ha una validità che scade. */
const WAITING: ReadonlySet<QuoteStatus> = new Set(["draft", "sent"]);

export function quoteValidity(
  validUntil: Date | null,
  status: QuoteStatus,
  now: Date = new Date(),
): Deadline {
  return deadlineOf(validUntil, !WAITING.has(status), now);
}

export const QUOTE_VALIDITY_COPY: DeadlineCopy = {
  overdue: (days) => `scaduto da ${giorni(days)}`,
  today: "scade oggi",
  upcoming: (days) => `valido ancora ${giorni(days)}`,
};

/**
 * Giornate stimate e tariffa media che ne risulta. Le giornate sono solo
 * presentazione (mai dentro i totali): senza stima su nessuna fase non c'è
 * niente da dividere.
 */
export function effortSummary(
  lines: { effortDays: number | null }[],
  subtotalAmount: number,
): { days: number; dailyRate: number } | null {
  const days = lines.reduce((sum, l) => sum + (l.effortDays ?? 0), 0);
  if (days <= 0) return null;
  return { days, dailyRate: subtotalAmount / days };
}

export type QuoteStepState = "done" | "current" | "todo";

export interface QuoteStep {
  label: string;
  state: QuoteStepState;
  /** Esito fuori dal percorso (rifiutato, scaduto, annullato): colore del tono. */
  tone: Tone | null;
  date: Date | null;
}

/**
 * Percorso Bozza → Inviato → Accettato → Fatturato. Un esito che esce dal
 * percorso prende il posto del passo in cui è avvenuto. Le date sono quelle
 * che il preventivo conosce: l'invio non ne ha una propria.
 */
export function quoteSteps(
  status: QuoteStatus,
  dates: {
    createdAt: Date;
    acceptedAt: Date | null;
    rejectedAt: Date | null;
    validUntil: Date | null;
    invoicedAt: Date | null;
  },
): QuoteStep[] {
  const step = (
    label: string,
    state: QuoteStepState,
    date: Date | null = null,
    tone: Tone | null = null,
  ): QuoteStep => ({ label, state, tone, date });

  const bozza = (state: QuoteStepState) => step("Bozza", state, dates.createdAt);
  switch (status) {
    case "draft":
      return [bozza("current"), step("Inviato", "todo"), step("Accettato", "todo"), step("Fatturato", "todo")];
    case "sent":
      return [bozza("done"), step("Inviato", "current"), step("Accettato", "todo"), step("Fatturato", "todo")];
    case "accepted":
      return [
        bozza("done"),
        step("Inviato", "done"),
        step("Accettato", "current", dates.acceptedAt),
        step("Fatturato", "todo"),
      ];
    case "invoiced":
      return [
        bozza("done"),
        step("Inviato", "done"),
        step("Accettato", "done", dates.acceptedAt),
        step("Fatturato", "current", dates.invoicedAt),
      ];
    case "rejected":
      return [bozza("done"), step("Inviato", "done"), step("Rifiutato", "current", dates.rejectedAt, "danger")];
    case "expired":
      return [bozza("done"), step("Inviato", "done"), step("Scaduto", "current", dates.validUntil, "warning")];
    case "cancelled":
      return [bozza("done"), step("Annullato", "current", null, "neutral")];
  }
}

export type QuoteNextStep =
  | { kind: "status"; status: "sent" | "accepted"; label: string }
  | { kind: "create-invoice" }
  | { kind: "open-invoice"; invoiceId: string }
  | null;

/** L'azione che fa avanzare il preventivo dallo stato in cui si trova. */
export function quoteNextStep(
  status: QuoteStatus,
  { canCreateInvoice, invoiceId }: { canCreateInvoice: boolean; invoiceId: string | null },
): QuoteNextStep {
  switch (status) {
    case "draft":
      return { kind: "status", status: "sent", label: "Segna come inviato" };
    case "sent":
      return { kind: "status", status: "accepted", label: "Segna come accettato" };
    case "accepted":
      return canCreateInvoice ? { kind: "create-invoice" } : null;
    case "invoiced":
      return invoiceId ? { kind: "open-invoice", invoiceId } : null;
    default:
      return null;
  }
}
