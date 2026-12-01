import { z } from "zod";
import { moduleKeySchema } from "@/lib/access-control/modules";
import { UNLIMITED_OVERRIDE } from "./subscription.entitlements";
import { isHttpsUrl } from "@/lib/https-url";

/**
 * Validazione dei valori che B5 scrivera' su fasce, override e impostazioni di piattaforma.
 * Un numero negativo diventerebbe un limite negativo (ogni upload rifiutato):
 * l'unico valore speciale ammesso e' -1 negli override ("nessun limite", come `"unlimited"`).
 */

const wholeNumber = z.number().int().safe();
/** Un limite di una fascia: intero >= 0, oppure null per "nessun limite". */
const planLimit = wholeNumber.min(0).nullable();

export const planLimitsSchema = z
  .object({
    storageLimitBytes: planLimit.optional(),
    userLimit: planLimit.optional(),
  })
  .strict();

/** Override di un'azienda: intero >= 0, null (torna alla fascia), "unlimited" o -1 (nessun limite). */
const overrideValue = z
  .union([wholeNumber.min(0), z.literal(UNLIMITED_OVERRIDE), z.literal("unlimited"), z.null()])
  .transform((v) => (v === UNLIMITED_OVERRIDE ? ("unlimited" as const) : v));

export const organizationOverridesSchema = z
  .object({
    storageBytes: overrideValue.optional(),
    users: overrideValue.optional(),
    /** `null` o `[]` = come la fascia, `"all"` = tutti i moduli, altrimenti l'elenco (chiavi di `MODULE_KEYS`). */
    modules: z.union([z.literal("all"), z.null(), z.array(moduleKeySchema).max(100)]).optional(),
  })
  .strict();

/** Nome e prezzo mensile (centesimi) di una fascia; `null` = prezzo non ancora deciso. */
export const planDetailsSchema = z
  .object({
    name: z.string().trim().min(1, "Il nome della fascia e' obbligatorio").max(60),
    priceCents: wholeNumber.min(0).max(100_000_000).nullable().optional(),
  })
  .strict();

/** Moduli di una fascia: `"all"` = tutti, altrimenti l'elenco (chiavi di `MODULE_KEYS`). */
export const planModulesSchema = z
  .object({ modules: z.union([z.literal("all"), z.array(moduleKeySchema).max(100)]) })
  .strict();

export const platformSettingsSchema = z
  .object({
    trialDays: wholeNumber.min(1).max(3650).optional(),
    /** Giorni di blocco prima della cancellazione automatica (C2): almeno 30. */
    lockedDeleteDays: wholeNumber.min(30).max(3650).optional(),
    /** Attesa dalla richiesta di cancellazione (C2): almeno 7 giorni di ripensamento. */
    deletionGraceDays: wholeNumber.min(7).max(365).optional(),
    /** Conservazione delle prove di accettazione dei testi legali, in mesi. */
    legalAcceptanceRetentionMonths: wholeNumber.min(1).max(600).optional(),
    /** Interruttori delle cancellazioni (C2): accendere richiede posta e APP_URL, lo controlla il servizio. */
    deletionRunEnabled: z.boolean().optional(),
    autoDeleteLocked: z.boolean().optional(),
    /** Interruttore dell'importazione degli archivi (C3): niente precondizioni da controllare qui. */
    importEnabled: z.boolean().optional(),
    /** Fascia delle nuove aziende in prova; che esista lo verifica il servizio. */
    defaultPlanKey: z.string().trim().min(1).max(60).optional(),
  })
  .strict();

/** Indirizzo di un testo legale: solo https, senza credenziali; vuoto = nessun testo. */
const legalUrl = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || isHttpsUrl(v), "L'indirizzo deve iniziare con https://");
const legalVersion = z
  .string()
  .trim()
  .max(40)
  .transform((v) => (v === "" ? null : v));

/**
 * Registrazione aperta (C1): tetto giornaliero e testi legali. L'indirizzo e la versione vanno in coppia
 * (entrambi o nessuno): una versione senza indirizzo, o il contrario, non dice cosa si accetta.
 * Gli interruttori non passano da qui: li scrive solo `setRegistrationSwitch`, che controlla le precondizioni.
 */
export const registrationSettingsSchema = z
  .object({
    registrationDailyCap: wholeNumber.min(1, "Il tetto va da 1 a 1000").max(1000, "Il tetto va da 1 a 1000").optional(),
    termsUrl: legalUrl.optional(),
    termsVersion: legalVersion.optional(),
    privacyUrl: legalUrl.optional(),
    privacyVersion: legalVersion.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    for (const [label, urlKey, versionKey] of [
      ["dei termini", "termsUrl", "termsVersion"],
      ["dell'informativa privacy", "privacyUrl", "privacyVersion"],
    ] as const) {
      if (v[urlKey] === undefined && v[versionKey] === undefined) continue;
      const hasUrl = (v[urlKey] ?? null) !== null;
      const hasVersion = (v[versionKey] ?? null) !== null;
      if (hasUrl && !hasVersion) ctx.addIssue({ code: "custom", path: [versionKey], message: `Manca la versione ${label}` });
      if (!hasUrl && hasVersion) ctx.addIssue({ code: "custom", path: [urlKey], message: `Manca l'indirizzo ${label}` });
    }
  });

export type PlanLimitsInput = z.input<typeof planLimitsSchema>;
export type OrganizationOverridesInput = z.input<typeof organizationOverridesSchema>;
export type PlanDetailsInput = z.input<typeof planDetailsSchema>;
export type PlanModulesInput = z.input<typeof planModulesSchema>;
export type PlatformSettingsInput = z.input<typeof platformSettingsSchema>;
export type RegistrationSettingsInput = z.input<typeof registrationSettingsSchema>;
