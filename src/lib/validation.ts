import { z } from "zod";

/**
 * Helper Zod condivisi. Gli schema specifici di ogni modulo stanno nei
 * rispettivi `*.schema.ts`; qui i mattoni riusabili.
 */

export const DEFAULT_CURRENCY = "EUR";

/** Identificatore (cuid) non vuoto. */
export const idSchema = z.string().min(1, "ID mancante");

/** Valuta ISO a 3 lettere. V1 monovaluta: default EUR. */
export const currencySchema = z
  .string()
  .trim()
  .length(3)
  .toUpperCase()
  .default(DEFAULT_CURRENCY);

/** Importo monetario non negativo, con al massimo 2 decimali. */
export const moneyAmountSchema = z
  .number()
  .finite()
  .nonnegative()
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9, {
    message: "Massimo 2 decimali",
  });

/** Importo strettamente positivo (es. movimenti soldi, pagamenti). */
export const positiveAmountSchema = moneyAmountSchema.refine((n) => n > 0, {
  message: "L'importo deve essere maggiore di zero",
});

/**
 * Stringa opzionale da form: "" (campo lasciato vuoto) → undefined, cioè
 * "non toccare il campo". Per i campi che non si azzerano mai da UI.
 */
export function optionalString(max = 2000) {
  return z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(max).optional(),
  );
}

/**
 * Stringa AZZERABILE da form (select con "Nessuno", input svuotabili):
 * "" → null ("azzera il campo"), undefined → "non toccare". Senza questa
 * distinzione un campo non sarebbe mai azzerabile in update (Prisma ignora
 * le chiavi undefined).
 */
export function clearableString(max = 2000) {
  return z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(max).nullable().optional(),
  );
}

/**
 * Enum AZZERABILE da form (select con "Nessuno"): stessa semantica di
 * `clearableString` ma per campi enum nativi Prisma (es. `TaskType`).
 * "" → null ("azzera il campo"), undefined → "non toccare".
 */
export function clearableEnum<T extends z.EnumLike>(e: T) {
  return z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.nativeEnum(e).nullable().optional(),
  );
}

/** Data opzionale da form: ""/null → undefined ("non toccare"). */
export const optionalDateSchema = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.date().optional(),
);

/** Data AZZERABILE da form: ""/null → null ("azzera"), undefined → "non toccare". */
export const clearableDateSchema = z.preprocess(
  (v) => (v === "" || v === null ? null : v),
  z.coerce.date().nullable().optional(),
);

/** Parametri di paginazione per le liste. */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type Pagination = z.infer<typeof paginationSchema>;

/** Ordinamento generico via query string. */
export const sortDirectionSchema = z.enum(["asc", "desc"]).default("desc");

/**
 * ID esterno per import idempotenti (Task, Note, Communication): namespace
 * obbligatorio che identifica la sorgente (`claude:`, `linear:`, ...), poi il
 * riferimento del documento/record; il frammento `#...` distingue più record
 * generati dallo stesso documento (es. "claude:docs/plans/x.md#setup-db").
 * Niente spazi; `#` ammesso una sola volta come separatore del frammento,
 * così la decomposizione sorgente/frammento non è ambigua.
 */
export const externalIdSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z][a-z0-9_-]{0,31}:[^\s#]{1,180}(#[^\s#]{1,60})?$/,
    "Formato atteso: <namespace>:<riferimento>[#<frammento>]",
  );
