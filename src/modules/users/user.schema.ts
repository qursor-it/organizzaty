import { z } from "zod";
import { DashboardView, ModuleAccessLevel, Role, TaxRegime, Theme } from "@/generated/prisma/client";
import { emailField } from "@/lib/email";
import { moduleKeySchema } from "@/lib/permissions";
import { NAME_MAX, plainName } from "@/lib/plain-name";

/** Tema opzionale: "" / "default" → null (usa default applicazione). */
const optTheme = z.preprocess((v) => {
  if (v === undefined) return undefined;
  if (v === "" || v === "default" || v === null) return null;
  return v;
}, z.nativeEnum(Theme).nullable().optional());

/** Stringa opzionale: "" e spazi → undefined. */
const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(255).optional(),
);

const optEmail = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().email().optional(),
);

/**
 * ID Discord (snowflake numerico), non lo username/handle: solo quello
 * produce un tag <@id> valido nelle notifiche. "" → undefined (non toccare).
 */
const discordUserId = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z
    .string()
    .trim()
    .regex(
      /^\d{15,25}$/,
      "Deve essere l'ID numerico Discord (solo cifre), non lo username",
    )
    .optional(),
);

/** Numero opzionale: "" / null → undefined (poi coercizione). */
function optNum<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    schema.optional(),
  );
}

export const loginSchema = z.object({
  email: emailField(),
  password: z.string().min(1, "Password richiesta"),
});

/** Email di accesso, canonica, per cercare chi entra (secondo passo del login). */
export const oauthEmailSchema = emailField();

/** Regola della password scelta da una persona (creazione, invito, recupero). */
export const newPasswordSchema = z.string().min(8, "Minimo 8 caratteri");

/** Creazione diretta con password (solo owner): l'email si normalizza come quella dell'invito. */
export const createUserWithPasswordSchema = z.object({
  // Il nome di chi invita finisce nelle email degli inviti: stesse regole della registrazione.
  name: plainName("Nome", NAME_MAX),
  email: emailField(),
  password: newPasswordSchema,
  role: z.nativeEnum(Role).default(Role.member),
});

export const changeRoleSchema = z.object({
  userId: z.string().min(1),
  role: z.nativeEnum(Role),
});

export const setActiveSchema = z.object({
  userId: z.string().min(1),
  isActive: z.boolean(),
});

export const updateUserSchema = z.object({
  userId: z.string().min(1),
  // Le regole sui nomi (`plainName`) le applica il service, solo se il nome cambia: lo schema non vede quello salvato.
  name: z.string().trim().min(1, "Nome richiesto").max(120),
  email: emailField(),
  role: z.nativeEnum(Role),
  isActive: z.boolean(),
  newPassword: z
    .string()
    .min(8, "Minimo 8 caratteri")
    .optional()
    .or(z.literal("")),
});

export const updateModuleAccessSchema = z.object({
  userId: z.string().min(1),
  grants: z
    .array(
      z.object({
        module: moduleKeySchema,
        level: z.nativeEnum(ModuleAccessLevel),
      }),
    )
    .min(1),
});

export const updateProfileSchema = z.object({
  firstName: optStr,
  lastName: optStr,
  displayName: optStr,
  vatNumber: optStr,
  taxCode: optStr,
  taxRegime: z.nativeEnum(TaxRegime).optional(),
  contributoPrevidenzialeRate: optNum(z.coerce.number().min(0).max(100)),
  invoicePrefix: optStr,
  invoiceCurrentYear: optNum(z.coerce.number().int().min(2000).max(2100)),
  invoiceNextSequence: optNum(z.coerce.number().int().min(1)),
  defaultMoneyAccountId: optStr,
  email: optEmail,
  phone: optStr,
  website: optStr,
  pec: optStr,
  sdi: optStr,
  addressLine1: optStr,
  addressLine2: optStr,
  city: optStr,
  postalCode: optStr,
  province: optStr,
  country: optStr,
  iban: optStr,
  bankName: optStr,
  logoUrl: optStr,
  discordUserId,
  googleCalendarEmail: optEmail,
  preferredTheme: optTheme,
  // Non nullable a DB: "" (campo assente dal form) vale "non toccare".
  defaultDashboard: z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.nativeEnum(DashboardView).optional(),
  ),
});

/**
 * Firma caricata dal profilo: solo raster (niente SVG, non serve e non va
 * sanificato), e piccola — il documento la incorpora come data-URI accanto ai
 * due loghi, e la richiesta al sidecar di stampa ha un tetto.
 */
export const SIGNATURE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_SIGNATURE_BYTES = 1024 * 1024;
