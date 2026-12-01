import { z } from "zod";
import { FileShareType } from "@/generated/prisma/client";
import { wallTimeToUtc } from "@/lib/datetime";
import {
  clearableDateSchema,
  clearableString,
  idSchema,
  optionalDateSchema,
  optionalString,
  paginationSchema,
} from "@/lib/validation";

/**
 * Validazione degli input delle condivisioni file esterne. Copre sia la console
 * interna (creazione/modifica/liste) sia i due input che arrivano dall'esterno
 * senza autenticazione: lo sblocco con password e l'invio di file.
 */

/** Invio file a un esterno (download) o richiesta file da un esterno (upload). */
export const fileShareTypeSchema = z.nativeEnum(FileShareType);

/** Limite file per singolo invio esterno. */
export const MAX_SUBMISSION_FILES = 10;

/**
 * Password della condivisione. bcrypt tronca a 72 byte: il tetto è esplicito
 * così l'utente vede l'errore invece di scoprire che i caratteri in eccesso
 * non contano. Niente `.trim()`: gli spazi fanno parte della password.
 */
export const sharePasswordSchema = z
  .string()
  .min(8, "Minimo 8 caratteri")
  .max(72, "Massimo 72 caratteri");

const SCADENZA_FUTURA = { message: "La scadenza deve essere futura" } as const;

/** Valore di un `<input type="date">`: solo il giorno, nessun orario. */
const SOLO_DATA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Una scadenza scelta come GIORNO vale fino alla fine di quel giorno.
 *
 * Senza questa normalizzazione "2026-09-20" verrebbe coerciato da Zod alla
 * mezzanotte UTC, cioè all'01:00/02:00 italiane: il link morirebbe all'alba del
 * giorno scelto invece che alla sua fine, e "oggi" — l'opzione più ovvia per un
 * link usa e getta — sarebbe sempre già passata, quindi rifiutata dal refine.
 *
 * Il fine giornata è quello di parete in Europe/Rome e passa da `wallTimeToUtc`
 * (DST-aware), come ogni altro orario locale dell'app. Un valore che l'orario
 * ce l'ha già (API, datetime completo, oggetto Date) attraversa intatto.
 */
function fineGiornataItaliana(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const giorno = v.trim();
  return SOLO_DATA.test(giorno) ? wallTimeToUtc(`${giorno}T23:59:59.999`) : v;
}

/**
 * Scadenza opzionale: assente = link senza termine. Una data già passata è
 * sempre un errore di compilazione — il link nascerebbe morto.
 */
const expiresAtSchema = z
  .preprocess(fineGiornataItaliana, optionalDateSchema)
  .refine((d) => d === undefined || d.getTime() > Date.now(), SCADENZA_FUTURA);

/**
 * In modifica la scadenza è AZZERABILE ("" → null = "togli la scadenza",
 * undefined = "non toccare", vedi clearableDateSchema); il vincolo "futura"
 * vale solo quando la data è valorizzata.
 */
const expiresAtNullableSchema = z
  .preprocess(fineGiornataItaliana, clearableDateSchema)
  .refine((d) => d == null || d.getTime() > Date.now(), SCADENZA_FUTURA);

/** Da query string: "" (select "Tutti") equivale al filtro assente. */
const blankToUndefined = (v: unknown) =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

export const createShareSchema = z.object({
  type: fileShareTypeSchema,
  title: z.string().trim().min(1, "Titolo richiesto").max(200),
  description: optionalString(2000),
  clientId: optionalString(200),
  password: sharePasswordSchema,
  expiresAt: expiresAtSchema,
});

export const updateShareSchema = z.object({
  title: z.string().trim().min(1, "Titolo richiesto").max(200).optional(),
  description: clearableString(2000),
  clientId: clearableString(200),
  expiresAt: expiresAtNullableSchema,
});

/** Reimpostazione password: invalida anche i cookie di sblocco già emessi. */
export const changeSharePasswordSchema = z.object({
  password: sharePasswordSchema,
});

/**
 * Lista della console interna: una pagina per tipo (Inviati / Richieste),
 * quindi `type` è obbligatorio. `state` filtra per validità del link:
 * "active" = non revocata e non scaduta, "inactive" il complemento.
 */
export const listSharesQuerySchema = paginationSchema.extend({
  type: fileShareTypeSchema,
  q: optionalString(200),
  clientId: optionalString(200),
  state: z.preprocess(blankToUndefined, z.enum(["all", "active", "inactive"]).default("all")),
});

/** Inbox "Ricevuti": "new" = non ancora presa in carico, "handled" = gestita. */
export const listSubmissionsQuerySchema = paginationSchema.extend({
  status: z.preprocess(blankToUndefined, z.enum(["all", "new", "handled"]).default("all")),
  clientId: optionalString(200),
  shareId: optionalString(200),
});

// --- Input pubblici (esterni non autenticati) ---

/**
 * Sblocco del link: nessun minimo di lunghezza qui, è un tentativo, non una
 * nuova password (un `min(8)` direbbe all'esterno quanto è lunga la vera).
 */
export const unlockShareSchema = z.object({
  password: z.string().min(1, "Password richiesta").max(72),
});

export const createSubmissionSchema = z.object({
  uploaderName: z.string().trim().min(1, "Nome richiesto").max(120),
  message: optionalString(2000),
});

/** Assegnazione di un invio ricevuto a un cliente (share generiche). */
export const assignSubmissionSchema = z.object({
  clientId: idSchema,
});
