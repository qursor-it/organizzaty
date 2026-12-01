import { z } from "zod";
import { PersonalInvoiceStatus } from "@/generated/prisma/client";
import {
  clearableString,
  currencySchema,
  optionalDateSchema,
} from "@/lib/validation";

// Come expense.schema: gli importi arrivano dai form come stringhe → coerce,
// con la stessa regola dei 2 decimali di moneyAmountSchema.
const importoSchema = z.coerce
  .number({ message: "Importo non valido" })
  .finite()
  .positive("L'importo deve essere maggiore di zero")
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9, {
    message: "Massimo 2 decimali",
  });

// "" → null (azzera il campo): vedi clearableString in src/lib/validation.ts.
const optStrNullable = clearableString(2000);

export const createPersonalClientSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(200),
  vatOrTaxCode: optStrNullable,
  email: optStrNullable,
  notes: optStrNullable,
});

export const updatePersonalClientSchema = createPersonalClientSchema.partial();

export const createPersonalInvoiceSchema = z.object({
  personalClientId: z.string().min(1, "Cliente richiesto"),
  number: z.string().trim().min(1, "Numero richiesto").max(50),
  issueDate: z.coerce.date(),
  description: z.string().trim().min(1, "Descrizione richiesta").max(500),
  amount: importoSchema,
  currency: currencySchema,
  // Conto PERSONALE di accredito: validato nel service (canPickPersonalAccount).
  toAccountId: z.string().min(1, "Conto di accredito richiesto"),
  // % di tasse da accantonare su questa fattura; "" (dal form) → undefined →
  // il service applica il default (personalTaxRate dell'utente, o 0).
  taxPercent: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.number().min(0, "Minimo 0").max(100, "Massimo 100").optional(),
  ),
  notes: optStrNullable,
});

export const updatePersonalInvoiceSchema = createPersonalInvoiceSchema.partial();

/** Cambio stato: paidAt richiesto solo verso `paid` (default: oggi). */
export const setPersonalInvoiceStatusSchema = z.object({
  status: z.nativeEnum(PersonalInvoiceStatus),
  paidAt: optionalDateSchema,
});

export const createPersonalTaxPaymentSchema = z.object({
  amount: importoSchema,
  currency: currencySchema,
  paidAt: z.coerce.date(),
  note: optStrNullable,
});

/** Percentuali di accantonamento (0–100), aggiornabili singolarmente. */
export const updateTaxRatesSchema = z.object({
  personalTaxRate: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.number().min(0, "Minimo 0").max(100, "Massimo 100").optional(),
  ),
  companyTaxRate: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.number().min(0, "Minimo 0").max(100, "Massimo 100").optional(),
  ),
});

/**
 * Scelta dei 2 slot conto AZIENDALI (principale/tasse): "" azzera, undefined
 * non tocca. Gli id vengono validati nel service. Gli slot personali non sono
 * impostabili dall'utente (li crea `ensurePersonalAccounts`).
 */
export const updatePersonalAccountsSchema = z.object({
  companyMainAccountId: clearableString(100),
  companyTaxAccountId: clearableString(100),
});

/** Query della pagina: anno fiscale; invalido/assente = anno corrente (Rome). */
export const personalFinanceQuerySchema = z.object({
  year: z.preprocess(
    (v) => {
      if (typeof v !== "string" || !/^\d{4}$/.test(v)) return undefined;
      return Number(v);
    },
    z.number().int().min(2000).max(2100).optional(),
  ),
});
