import { z } from "zod";
import { TaxRegime, Theme } from "@/generated/prisma/client";
import { TOGGLEABLE_MODULE_GROUPS, type ModuleGroupKey } from "@/lib/access-control/modules";
import { QUOTE_DOC_FONT_KEYS } from "@/lib/quote-doc/fonts";

/** Stringa per campi NON nullable: "" → undefined (preserva il valore esistente). */
const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(2000).optional(),
);

/** Stringa per campi nullable: "" → null (azzera il valore salvato). */
const nullableStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(2000).nullable().optional(),
);

function optNum<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    schema.optional(),
  );
}

/** Numero nullable: "" o null → null (azzera), undefined → non toccare. */
const nullableNum = z.preprocess(
  (v) => (v === "" || v === null ? null : v),
  z.coerce.number().min(0).nullable().optional(),
);

/** Data nullable: "" o null → null (azzera), undefined → non toccare. */
const nullableDate = z.preprocess(
  (v) => (v === "" || v === null ? null : v),
  z.coerce.date().nullable().optional(),
);

/**
 * Tipi MIME ammessi per il LOGO della board (quello in testata ai preventivi,
 * nella barra laterale e sulle pagine pubbliche).
 *
 * Stessa lista del logo cliente (`CLIENT_LOGO_MIME_TYPES`) e per le stesse
 * ragioni. L'SVG può contenere script e riferimenti esterni e qui finisce
 * dentro l'HTML del documento che mandiamo al sidecar di stampa e dentro pagine
 * pubbliche: per questo `setBrandLogo` salva solo l'output di `sanitizeSvg`.
 */
export const BRAND_LOGO_MIME_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
];

/**
 * Tetto dedicato al logo della board, uguale a `MAX_CLIENT_LOGO_BYTES`: i due
 * loghi viaggiano nello stesso documento e verso lo stesso sidecar, quindi
 * condividono lo stesso vincolo di stampa (il file entra nell'HTML come
 * data-URI, che lo gonfia di ~4/3 contro il cap del body del sidecar).
 */
export const MAX_BRAND_LOGO_BYTES = 5 * 1024 * 1024;

/** Host ammessi per i webhook Discord. */
const DISCORD_WEBHOOK_HOSTS = new Set(["discord.com", "discordapp.com"]);

/**
 * URL webhook Discord: solo https su dominio discord.com/discordapp.com
 * (previene SSRF verso host interni). "" o null → null (azzera), come nullableStr.
 */
const discordWebhookUrlSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z
    .string()
    .trim()
    .max(2000)
    .url()
    .nullable()
    .optional()
    .refine((v) => {
      if (v === null || v === undefined) return true;
      try {
        const { protocol, host } = new URL(v);
        return (
          protocol === "https:" &&
          (DISCORD_WEBHOOK_HOSTS.has(host) || host.endsWith(".discord.com"))
        );
      } catch {
        return false;
      }
    }, "Deve essere un webhook Discord https valido"),
);

/**
 * Sito del brand: diventa un link cliccabile (barra laterale, pagina pubblica
 * di una proposta di call), quindi lo schema accetta solo http/https. Senza
 * questo vincolo un `javascript:` salvato qui finirebbe dritto in un `href`.
 */
const websiteUrlSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z
    .string()
    .trim()
    .max(2000)
    .url()
    .nullable()
    .optional()
    .refine((v) => {
      if (v === null || v === undefined) return true;
      try {
        const { protocol } = new URL(v);
        return protocol === "http:" || protocol === "https:";
      } catch {
        return false;
      }
    }, "Deve essere un indirizzo http o https"),
);

/**
 * Aggiornamento parziale delle impostazioni (tutti i campi opzionali).
 *
 * Sono rimasti fuori i campi che nessuno legge — nome app, email e telefono
 * del brand, timezone/locale/formato data (l'app usa `APP_TIMEZONE` e it-IT),
 * soglia bollo, prefisso e note di default delle fatture, condizioni e
 * template di default dei preventivi: erano modificabili senza che il valore
 * salvato avesse alcun effetto. Restano invece nello schema `brandLogoUrl` e
 * la configurazione storage, che il codice legge davvero anche se oggi la
 * pagina non li espone.
 */
export const updateSettingsSchema = z.object({
  brandName: optStr,
  brandLogoUrl: nullableStr,
  brandWebsite: websiteUrlSchema,
  defaultCurrency: optStr,
  quoteNumberPrefix: optStr,
  quoteNumberIncludeYear: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  quoteNumberNextSequence: optNum(z.coerce.number().int().min(1)),
  quoteDefaultTaxRate: optNum(z.coerce.number().min(0).max(100)),
  quoteDefaultValidityDays: optNum(z.coerce.number().int().min(0).max(365)),
  quoteFontFamily: optNum(z.enum(QUOTE_DOC_FONT_KEYS)),
  marcaDaBolloAmount: optNum(z.coerce.number().min(0)),
  invoiceDefaultPaymentDueDays: optNum(z.coerce.number().int().min(0).max(365)),
  taskAutoArchiveDays: optNum(z.coerce.number().int().min(0).max(3650)),
  taskStaleReminderDays: optNum(z.coerce.number().int().min(0).max(3650)),
  revenueGoalEnabled: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  revenueGoalAmount: nullableNum,
  revenueGoalDeadline: nullableDate,
  mcpEnabled: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordWebhookUrl: discordWebhookUrlSchema,
  discordEnabled: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordNotifyTaskAssigned: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordNotifyCalendarEvent: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordNotifyCallProposalCreated: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordNotifyCallProposalConfirmed: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordNotifyCallProposalDeclined: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordNotifyCallProposalSelected: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordNotifyTaskStale: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  discordNotifyLeadReceived: optNum(
    z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]),
  ),
  // Stringa vuota = "non toccare", come per gli altri campi: senza il
  // preprocess un `""` in arrivo farebbe fallire l'intero aggiornamento
  // invece del solo campo, e nessuno degli altri verrebbe salvato.
  defaultTheme: optNum(z.nativeEnum(Theme)),
});

/** Testo azzerabile: "" vale null, così svuotare il campo nel form cancella il dato. */
const companyText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(max).nullable().optional(),
  );

const companyEmail = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().email("Email non valida").nullable().optional(),
);

/**
 * Identità fiscale dell'azienda (usata solo in modalità `azienda`). Il form
 * invia tutti i campi: "" azzera, `undefined` non tocca (chiamate da API).
 */
export const updateCompanyIdentitySchema = z.object({
  companyLegalName: companyText(200),
  companyVatNumber: companyText(32),
  companyTaxCode: companyText(32),
  companyTaxRegime: z.nativeEnum(TaxRegime).optional(),
  companyContributoPrevidenzialeRate: optNum(z.coerce.number().min(0).max(100)),
  companySdi: companyText(16),
  companyPec: companyEmail,
  companyAddressLine1: companyText(200),
  companyAddressLine2: companyText(200),
  companyCity: companyText(100),
  companyPostalCode: companyText(16),
  companyProvince: companyText(8),
  companyCountry: companyText(2),
  companyIban: companyText(40),
  companyBankName: companyText(120),
  companyDefaultMoneyAccountId: companyText(64),
});

export const changeInvoicingModeSchema = z.object({
  mode: z.enum(["professionista", "azienda"]),
});

/** Prefisso e primo numero della numerazione dell'azienda. */
export const updateCompanyNumberingSchema = z.object({
  prefix: z
    .string()
    .trim()
    .min(1, "Prefisso richiesto")
    .max(10, "Massimo 10 caratteri")
    .regex(/^[A-Za-z0-9]+$/, "Solo lettere e cifre"),
  nextSequence: z.coerce.number().int().min(1).max(999999),
});


const MODULE_GROUP_KEYS = TOGGLEABLE_MODULE_GROUPS.map((g) => g.key) as [ModuleGroupKey, ...ModuleGroupKey[]];

/** Gruppi di moduli da spegnere (tutti gli altri restano accesi). */
export const updateDisabledModulesSchema = z.object({
  disabledGroups: z.array(z.enum(MODULE_GROUP_KEYS)),
});
