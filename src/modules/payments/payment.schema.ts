import { z } from "zod";
import { PaymentMethod, PaymentStatus } from "@/generated/prisma/client";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(2000).optional(),
);
const optDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);

/** Casella di un form: spuntata ("1"/"true"/"on") o no; assente = no. */
const checkbox = z.preprocess(
  (v) => v === true || v === "1" || v === "true" || v === "on",
  z.boolean(),
);

/**
 * Accantonamento tasse opzionale di un incasso ricevuto: la percentuale
 * dell'incassato passa dal conto di accredito al conto di riserva tasse.
 * Senza percentuale o senza conto non si accantona nulla. La marca da bollo
 * di una fattura è esclusa dalla base salvo `includeMarcaDaBollo`.
 */
export const taxSetAsideFields = {
  taxPercent: z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.coerce.number().min(0).max(100).optional(),
  ),
  taxAccountId: optStr,
  includeMarcaDaBollo: checkbox,
};

const paymentFields = z.object({
  clientId: z.string().min(1, "Cliente richiesto"),
  invoiceId: optStr,
  projectId: optStr,
  amount: z.coerce.number().positive("L'importo deve essere maggiore di zero"),
  method: z.nativeEnum(PaymentMethod).default(PaymentMethod.bank_transfer),
  status: z.nativeEnum(PaymentStatus).default(PaymentStatus.expected),
  paymentDate: optDate,
  expectedDate: optDate,
  notes: optStr,
  /** Conto su cui accreditare se received (override del default del socio). */
  toAccountId: optStr,
});

export const createPaymentSchema = paymentFields.extend(taxSetAsideFields);

export const updatePaymentSchema = paymentFields.partial().extend({
  // Token di concorrenza ottimistica: se valorizzato, l'update fallisce con
  // ConflictError se il pagamento è stato modificato nel frattempo da altri.
  expectedUpdatedAt: optDate,
});

/**
 * Incasso registrato dalla scheda fattura: nasce sempre ricevuto, e cliente e
 * progetto vengono dalla fattura, quindi qui ci sono solo i dati dell'incasso.
 */
export const registerInvoicePaymentSchema = z.object({
  amount: z.coerce.number().positive("L'importo deve essere maggiore di zero"),
  method: z.nativeEnum(PaymentMethod).default(PaymentMethod.bank_transfer),
  paymentDate: optDate,
  toAccountId: optStr,
  notes: optStr,
  ...taxSetAsideFields,
});

/**
 * «Segna come pagata» dalla scheda fattura: la fattura diventa pagata e, se
 * richiesto, si registra l'incasso del residuo sul conto scelto, con
 * l'eventuale accantonamento tasse.
 */
export const markInvoicePaidWithPaymentSchema = z.object({
  createPayment: checkbox,
  toAccountId: optStr,
  ...taxSetAsideFields,
});

/**
 * Conferma di un incasso atteso: dove entra e quando. L'importo resta quello
 * atteso (per cambiarlo si modifica l'incasso).
 */
export const receiveExpectedPaymentSchema = z.object({
  toAccountId: z.string().trim().min(1, "Seleziona il conto di accredito"),
  paymentDate: optDate,
  ...taxSetAsideFields,
});

export const changePaymentStatusSchema = z.object({
  status: z.nativeEnum(PaymentStatus),
  toAccountId: optStr,
});

export const listPaymentsQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(PaymentStatus).optional(),
  clientId: optStr,
  invoiceId: optStr,
});
