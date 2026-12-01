import { z } from "zod";
import { MoneyAccountType } from "@/generated/prisma/client";
import {
  clearableString,
  optionalDateSchema,
  optionalString,
  paginationSchema,
} from "@/lib/validation";

const optStr = optionalString(2000);
// "" = azzera (torna conto aziendale), undefined = non toccare.
const optStrNullable = clearableString(200);
const optDate = optionalDateSchema;

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(120),
  type: z.nativeEnum(MoneyAccountType).default(MoneyAccountType.other),
  initialBalance: z.coerce.number().default(0),
  isActive: z.coerce.boolean().default(true),
  notes: optStr,
  /// Proprietario (conto personale dell'utente); null = conto aziendale.
  ownerUserId: optStrNullable,
});

// initialBalance è create-only: il saldo è derivato (initialBalance + Σ
// movimenti) e non va mai sovrascritto in update — eventuali correzioni
// passano da un movimento di rettifica, non dalla modifica del campo.
export const updateAccountSchema = createAccountSchema
  .omit({ initialBalance: true })
  .partial();

export const createMovementSchema = z
  .object({
    fromAccountId: optStr,
    toAccountId: optStr,
    clientId: optStr,
    projectId: optStr,
    invoiceId: optStr,
    paymentId: optStr,
    expenseId: optStr,
    amount: z.coerce.number().positive("L'importo deve essere maggiore di zero"),
    movementDate: optDate,
    reason: optStr,
    notes: optStr,
  })
  .refine((d) => d.fromAccountId || d.toAccountId, {
    message: "Almeno un conto (from o to) è richiesto",
    path: ["fromAccountId"],
  })
  .refine((d) => !d.fromAccountId || d.fromAccountId !== d.toAccountId, {
    message: "I conti di origine e destinazione non possono coincidere",
    path: ["toAccountId"],
  });

export const listMovementsQuerySchema = paginationSchema.extend({
  accountId: optStr,
  clientId: optStr,
  /** Testo cercato in causale e note del movimento. */
  search: optStr,
  /** Intervallo sulla data del movimento (estremi inclusi). */
  from: optionalDateSchema,
  to: optionalDateSchema,
});
