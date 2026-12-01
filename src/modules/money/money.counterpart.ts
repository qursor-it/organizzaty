import type { MovementInvoiceRef } from "./money.types";

/**
 * Risoluzione della controparte di un movimento: quale fattura lo ha originato
 * e a quale cliente si riferisce.
 *
 * `MoneyMovement` porta solo id scalari (nessuna relation Prisma), quindi il
 * repository carica a lotti pagamenti, fatture e clienti e passa qui le mappe:
 * questa logica resta pura e quindi testabile senza DB, come `money.balance.ts`.
 */

/** Riga di movimento da risolvere: bastano gli id dei collegamenti. */
export interface MovementLinks {
  invoiceId: string | null;
  clientId: string | null;
  paymentId: string | null;
}

/** Collegamenti del pagamento che ha generato il movimento. */
export interface PaymentLinks {
  invoiceId: string | null;
  clientId: string | null;
}

/** Dati minimi della fattura, già filtrata sui soli record non cancellati. */
export interface InvoiceLinks {
  number: string;
  clientId: string | null;
}

/** Mappe caricate a lotti dal repository, indicizzate per id. */
export interface CounterpartMaps {
  payments: ReadonlyMap<string, PaymentLinks>;
  invoices: ReadonlyMap<string, InvoiceLinks>;
  clientNames: ReadonlyMap<string, string>;
}

export interface MovementCounterpart {
  /** Fattura collegata, diretta o via pagamento; null se assente o cancellata. */
  invoice: MovementInvoiceRef | null;
  /** Nome del cliente controparte, null se non risalibile. */
  clientName: string | null;
}

/**
 * Fattura e cliente di un movimento.
 *
 * La fattura si prende prima dal collegamento diretto, poi da quello del
 * pagamento. Il cliente segue la stessa idea ma parte dalla fattura risolta
 * (è il dato più preciso: è a quel cliente che la fattura è stata emessa) e
 * ripiega sul cliente del movimento e infine su quello del pagamento — il
 * primo id di cui conosciamo il nome vince. Una fattura soft-deleted non è
 * nella mappa: il movimento resta senza link ma il cliente si trova comunque
 * dai fallback.
 */
export function resolveMovementCounterpart(
  movement: MovementLinks,
  maps: CounterpartMaps,
): MovementCounterpart {
  const payment = movement.paymentId
    ? (maps.payments.get(movement.paymentId) ?? null)
    : null;

  const invoiceId = movement.invoiceId ?? payment?.invoiceId ?? null;
  const invoiceRow = invoiceId ? (maps.invoices.get(invoiceId) ?? null) : null;
  const invoice =
    invoiceId && invoiceRow ? { id: invoiceId, number: invoiceRow.number } : null;

  const candidati = [invoiceRow?.clientId, movement.clientId, payment?.clientId];
  let clientName: string | null = null;
  for (const id of candidati) {
    if (!id) continue;
    const nome = maps.clientNames.get(id);
    if (nome) {
      clientName = nome;
      break;
    }
  }

  return { invoice, clientName };
}
