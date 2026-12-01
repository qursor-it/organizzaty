import { cache } from "react";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { resolveTaxRate } from "@/lib/fiscal";
import { currentOrganizationId } from "@/lib/organization-context";
import { formatBytes } from "@/lib/format-size";
import { matchesImageSignature } from "@/lib/image-signature";
import { modulesOfGroups, type ModuleKey } from "@/lib/access-control/modules";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { brandLogoKey, createStorageProvider } from "@/lib/storage";
import { sanitizeSvg, SVG_MIME_TYPE } from "@/lib/svg-sanitize";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { assertCompanyAccount } from "@/modules/money/money.service";
import { canManageServiceAccount } from "@/modules/users/user.permissions";
import * as userRepo from "@/modules/users/user.repository";
import { createServiceAccount } from "@/modules/users/user.service";
import * as settingsRepo from "./settings.repository";
import { canEditSettings, canManageModules } from "./settings.permissions";
import {
  BRAND_LOGO_MIME_TYPES,
  MAX_BRAND_LOGO_BYTES,
  updateCompanyIdentitySchema,
  updateDisabledModulesSchema,
  updateSettingsSchema,
} from "./settings.schema";
import type { AppSettingsData } from "./settings.types";

/** Formatta un numero preventivo dai parametri condivisi. */
export function formatQuoteNumber(
  prefix: string,
  includeYear: boolean,
  sequence: number,
  year: number = new Date().getFullYear(),
): string {
  const seq = sequence.toString().padStart(3, "0");
  return includeYear ? `${prefix}-${year}-${seq}` : `${prefix}-${seq}`;
}

/**
 * Lettura impostazioni (tutti i ruoli). Crea il singleton se mancante.
 * Memoizzata per-richiesta: letture multiple nello stesso render → una query.
 *
 * Ritorna SEMPRE l'oggetto completo, inclusi i campi sensibili
 * (`discordWebhookUrl`, storage). Uso interno server-side (altri service,
 * pagina impostazioni con controllo `canEdit` a parte) — non esporre
 * direttamente via API a chiamanti non verificati: usare
 * `getSettingsForActor` per quello.
 */
export async function getSettings(): Promise<AppSettingsData> {
  return settingsOfOrganization(await currentOrganizationId());
}

/**
 * La memoizzazione per richiesta è per azienda: nella stessa richiesta il
 * titolo della pagina e la pagina possono leggere aziende diverse (pagine
 * pubbliche, brand anonimo), e una cache senza chiave darebbe a una le
 * impostazioni dell'altra.
 */
const settingsOfOrganization = cache(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- è la chiave della cache
  async (_organizationId: string): Promise<AppSettingsData> => settingsRepo.getOrCreate(),
);

/**
 * Aliquota IVA da precompilare in un nuovo preventivo/fattura emesso da
 * `issuerUserId`: il default delle impostazioni, o 0 se l'emittente è in regime
 * forfettario. Stessa regola (`resolveTaxRate`) che quote/invoice service
 * applicano al salvataggio, così il valore mostrato nel form coincide con
 * quello che verrà salvato.
 */
export async function getDefaultTaxRateForIssuer(issuerUserId: string): Promise<number> {
  const [settings, profile] = await Promise.all([getSettings(), userRepo.getProfile(issuerUserId)]);
  // Stessa scelta di resolveFiscalIssuer (qui non serve: legge già le impostazioni e il profilo).
  const forfettario =
    settings.invoicingMode === "azienda"
      ? settings.companyTaxRegime === "forfettario"
      : profile?.taxRegime === "forfettario";
  return resolveTaxRate({ forfettario, settingsDefault: settings.quoteDefaultTaxRate });
}

/**
 * Il modulo è spento per l'azienda corrente? Per i percorsi senza utente (link
 * pubblici di proposte di call e condivisioni), dove `hasModuleAccess` non c'è.
 */
export async function isModuleDisabledForOrganization(module: ModuleKey): Promise<boolean> {
  return (await getSettings()).disabledModules.includes(module);
}

/** Identità visiva mostrabile a un destinatario non autenticato. */
export interface PublicBrand {
  name: string;
  logoUrl: string | null;
  website: string | null;
}

/**
 * Brand per le pagine pubbliche (link di una proposta di call): nessun attore
 * autenticato, quindi si espone solo ciò che è già destinato a essere visto da
 * fuori — nome, logo e sito. Tutto il resto delle impostazioni resta dentro.
 */
export async function getPublicBrand(): Promise<PublicBrand> {
  const settings = await getSettings();
  return {
    name: settings.brandName,
    logoUrl: settings.brandLogoUrl,
    website: settings.brandWebsite,
  };
}

/** Campi sensibili da redigere per chi non può modificare le impostazioni. */
const SENSITIVE_SETTINGS_FIELDS = [
  "discordWebhookUrl",
] as const satisfies readonly (keyof AppSettingsData)[];

/**
 * Lettura impostazioni per un attore autenticato specifico: per chi non ha
 * permesso di modifica (member) redige i campi sensibili (secret del webhook
 * Discord, config storage R2) prima di restituire l'oggetto. Owner/admin
 * ricevono l'oggetto completo (necessario per la UI di modifica).
 */
export async function getSettingsForActor(
  actor: AuthUser,
): Promise<AppSettingsData> {
  const settings = await getSettings();
  if (canEditSettings(actor)) return settings;

  const redacted = { ...settings };
  for (const field of SENSITIVE_SETTINGS_FIELDS) {
    redacted[field] = null;
  }
  return redacted;
}

export async function updateSettings(
  actor: AuthUser,
  input: unknown,
): Promise<AppSettingsData> {
  requirePermission(canEditSettings(actor), "Solo owner/admin");
  const data = updateSettingsSchema.parse(input);
  const before = await settingsRepo.getOrCreate();
  const after = await settingsRepo.update(data, actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "settings.updated",
    entityType: "AppSettings",
    entityId: after.organizationId,
    before,
    after,
  });
  // Accendere il connettore e avere il suo service account sono la stessa
  // cosa: lo crea chi può (l'owner). Se lo accende un admin, l'owner lo troverà
  // da creare nelle Impostazioni. Un errore qui non annulla il salvataggio.
  if (data.mcpEnabled === true && before.mcpEnabled !== true && canManageServiceAccount(actor)) {
    try {
      await createServiceAccount(actor);
    } catch (error) {
      console.error("[settings] service account non creato all'attivazione del connettore:", error);
    }
  }
  return after;
}

/**
 * Identità fiscale dell'azienda (modalità `azienda`). Chi ha `settings: manage`.
 * Si può compilare anche in modalità professionista: il cambio di modalità
 * richiede ragione sociale e partita IVA già inserite.
 */
export async function updateCompanyIdentity(actor: AuthUser, input: unknown): Promise<AppSettingsData> {
  requirePermission(canEditSettings(actor), "Solo owner/admin");
  const data = updateCompanyIdentitySchema.parse(input);
  // Il conto di incasso dell'azienda è un conto aziendale (senza proprietario), come gli altri incassi.
  if (data.companyDefaultMoneyAccountId) await assertCompanyAccount(data.companyDefaultMoneyAccountId);
  const before = await settingsRepo.getOrCreate();
  const after = await settingsRepo.updateCompanyIdentity(data, actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "settings.company_identity_updated",
    entityType: "AppSettings",
    entityId: after.organizationId,
    before: companyIdentitySnapshot(before),
    after: companyIdentitySnapshot(after),
  });
  return after;
}

/** Solo i campi dell'identità: l'oggetto intero nell'audit sarebbe rumore. */
function companyIdentitySnapshot(s: AppSettingsData) {
  return {
    companyLegalName: s.companyLegalName,
    companyVatNumber: s.companyVatNumber,
    companyTaxCode: s.companyTaxCode,
    companyTaxRegime: s.companyTaxRegime,
    companyContributoPrevidenzialeRate: s.companyContributoPrevidenzialeRate,
    companySdi: s.companySdi,
    companyPec: s.companyPec,
    companyIban: s.companyIban,
    companyDefaultMoneyAccountId: s.companyDefaultMoneyAccountId,
  };
}

/**
 * Spegne i gruppi di moduli dati e riaccende tutti gli altri (solo owner). I dati
 * dei moduli spenti restano: riaccendendoli tornano com'erano. Vale dalla
 * richiesta successiva, perché i moduli spenti si leggono con la membership.
 */
export async function updateDisabledModules(actor: AuthUser, input: unknown): Promise<AppSettingsData> {
  requirePermission(canManageModules(actor), "Solo l'owner può spegnere o riaccendere i moduli");
  const { disabledGroups } = updateDisabledModulesSchema.parse(input);
  const before = await settingsRepo.getOrCreate();
  const after = await settingsRepo.updateDisabledModules(modulesOfGroups(disabledGroups), actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "settings.modules_updated",
    entityType: "AppSettings",
    entityId: after.organizationId,
    before: { disabledModules: before.disabledModules },
    after: { disabledModules: after.disabledModules },
  });
  return after;
}

/** Riserva il prossimo numero preventivo (usato dal modulo preventivi). */
export async function reserveQuoteNumber(): Promise<string> {
  const { prefix, includeYear, sequence } =
    await settingsRepo.reserveQuoteSequence();
  return formatQuoteNumber(prefix, includeYear, sequence);
}

// --- Logo della board --------------------------------------------------------

/**
 * Indirizzo con cui l'app serve il logo caricato dalla pagina Impostazioni.
 *
 * Il percorso è fisso, ma la route è pubblica e senza utente: l'azienda a cui
 * appartiene il logo viaggia nell'indirizzo (`?org=`). Il `?v=` è
 * l'identificativo del file caricato: la route risponde con una cache lunga,
 * quindi senza di esso chi sostituisce il logo continuerebbe a vedere il
 * vecchio finché quella cache non scade. Cambiando indirizzo a ogni
 * caricamento il problema non si pone. Gli indirizzi senza `org` (salvati
 * prima della multi-azienda) restano validi: la route li serve se c'è una
 * sola azienda.
 *
 * `quote-version.service` sa riconoscere questo indirizzo e riportarlo al file
 * sullo storage, così il logo entra negli asset copiati di una versione invece
 * di restare una richiesta di rete che il sidecar di stampa non potrebbe fare.
 */
export function brandLogoRouteUrl(version: string | null | undefined, organizationId: string): string {
  const base = "/api/v1/settings/brand-logo";
  const params = [`org=${encodeURIComponent(organizationId)}`];
  if (version) params.push(`v=${encodeURIComponent(version)}`);
  return `${base}?${params.join("&")}`;
}

/**
 * Parte variabile della chiave (`settings/brand-logo-<uuid>.png` → `<uuid>`):
 * serve solo come marcatore di versione nell'URL, quindi un formato inatteso
 * non è un errore — si ripiega sull'intera chiave.
 */
function brandLogoVersionToken(storageKey: string): string {
  return /brand-logo-([A-Za-z0-9-]+)\./.exec(storageKey)?.[1] ?? storageKey;
}

/** Logo della board già caricato: dove si mostra e dove stanno i byte. */
export interface BrandLogo {
  previewUrl: string;
  storageKey: string;
  mimeType: string;
}

/**
 * Logo caricato, `null` se la board non ne ha uno (o se `brandLogoUrl` è un
 * indirizzo scritto a mano, dietro cui non ci sono byte nostri).
 *
 * Risolutore di composizione SENZA controllo permessi, per costruzione: il
 * logo del brand è già destinato a essere visto da fuori — lo mostrano le
 * pagine pubbliche di una proposta di call e di una condivisione — quindi qui
 * non c'è nulla da autorizzare.
 */
export async function getBrandLogo(): Promise<BrandLogo | null> {
  const settings = await getSettings();
  if (!settings.brandLogoStorageKey || !settings.brandLogoMimeType) return null;
  return {
    previewUrl:
      settings.brandLogoUrl ??
      brandLogoRouteUrl(
        brandLogoVersionToken(settings.brandLogoStorageKey),
        await currentOrganizationId(),
      ),
    storageKey: settings.brandLogoStorageKey,
    mimeType: settings.brandLogoMimeType,
  };
}

/** Byte del logo, per la route che lo serve. */
export async function readBrandLogoContent(): Promise<{
  data: Buffer;
  mimeType: string;
}> {
  const logo = await getBrandLogo();
  if (!logo) throw new NotFoundError("Logo non trovato");
  const provider = createStorageProvider();
  return { data: await provider.get(logo.storageKey), mimeType: logo.mimeType };
}

/** File in arrivo dalla card di caricamento: già in memoria, non ancora validato. */
export interface BrandLogoUpload {
  mimeType: string;
  size: number;
  data: Buffer;
}

/**
 * Carica il logo della board.
 *
 * Stesso permesso del resto delle impostazioni (`canEditSettings`,
 * owner/admin): è configurazione condivisa, non un dato personale. NON passa
 * dal modulo allegati di proposito — questo file non appartiene all'area
 * documentale del team, è dell'applicazione, e non deve comparire fra i
 * documenti né dipendere da `attachments: write`.
 *
 * Validazioni allineate al logo cliente (`setClientLogo`): solo raster fra
 * `BRAND_LOGO_MIME_TYPES` e sotto `MAX_BRAND_LOGO_BYTES`, perché il documento
 * incorpora il logo come data-URI e oltre quel tetto la stampa non parte.
 *
 * L'ORDINE conta: si scrive il file nuovo, poi si aggiornano le impostazioni,
 * e solo alla fine si cancella il vecchio. Al contrario, un fallimento a metà
 * avrebbe lasciato le impostazioni a puntare a un oggetto già cancellato; così
 * il caso peggiore è un file orfano sullo storage, che non rompe niente.
 *
 * Il caricamento SOVRASCRIVE `brandLogoUrl`: se c'era un indirizzo scritto a
 * mano (il campo resta modificabile via API, vedi `updateSettingsSchema`), da
 * qui in poi vale il file caricato. È la scelta meno sorprendente — chi carica
 * un logo si aspetta di vedere quello.
 */
export async function setBrandLogo(
  actor: AuthUser,
  file: BrandLogoUpload,
): Promise<AppSettingsData> {
  requirePermission(canEditSettings(actor), "Solo owner/admin");

  if (!file.data || file.size <= 0) {
    throw new ValidationError("Nessun file selezionato");
  }
  if (!BRAND_LOGO_MIME_TYPES.includes(file.mimeType)) {
    throw new ValidationError("Formato logo non supportato: usa PNG, JPEG, WebP o SVG");
  }
  if (file.size > MAX_BRAND_LOGO_BYTES) {
    throw new ValidationError(
      `Logo troppo grande: massimo ${formatBytes(MAX_BRAND_LOGO_BYTES)}`,
    );
  }
  // Il tipo dichiarato dal browser non basta: i magic bytes sono la stessa
  // barriera che la pipeline allegati applica a ogni file caricato. L'SVG non
  // ha magic bytes: si verifica la radice e si salvano i byte SANIFICATI.
  let data = file.data;
  if (file.mimeType === SVG_MIME_TYPE) {
    const clean = sanitizeSvg(file.data);
    if (!clean) {
      throw new ValidationError("Contenuto file non corrispondente al tipo dichiarato");
    }
    data = clean;
  } else if (!matchesImageSignature(file.mimeType, file.data)) {
    throw new ValidationError("Contenuto file non corrispondente al tipo dichiarato");
  }

  const before = await settingsRepo.getOrCreate();
  const provider = createStorageProvider();
  const key = brandLogoKey(await currentOrganizationId(), file.mimeType);
  await provider.put(key, data, file.mimeType);

  const after = await settingsRepo.setBrandLogo(
    {
      brandLogoUrl: brandLogoRouteUrl(brandLogoVersionToken(key), await currentOrganizationId()),
      brandLogoStorageKey: key,
      brandLogoMimeType: file.mimeType,
    },
    actor.id,
  );

  // Stessa `action` di `updateSettings`: per il registro è un campo delle
  // impostazioni che cambia. In before/after i soli tre campi toccati, come fa
  // `setClientLogo` — l'oggetto intero qui sarebbe rumore.
  await writeAuditLog({
    userId: actor.id,
    action: "settings.updated",
    entityType: "AppSettings",
    entityId: after.organizationId,
    before: brandLogoAuditSnapshot(before),
    after: brandLogoAuditSnapshot(after),
  });

  await deleteLogoObject(provider, before.brandLogoStorageKey);
  return after;
}

/** Rimuove il logo della board e cancella il file: qui non c'è nulla da conservare. */
export async function removeBrandLogo(actor: AuthUser): Promise<AppSettingsData> {
  requirePermission(canEditSettings(actor), "Solo owner/admin");
  const before = await settingsRepo.getOrCreate();
  const after = await settingsRepo.setBrandLogo(
    { brandLogoUrl: null, brandLogoStorageKey: null, brandLogoMimeType: null },
    actor.id,
  );
  await writeAuditLog({
    userId: actor.id,
    action: "settings.updated",
    entityType: "AppSettings",
    entityId: after.organizationId,
    before: brandLogoAuditSnapshot(before),
    after: brandLogoAuditSnapshot(after),
  });
  await deleteLogoObject(createStorageProvider(), before.brandLogoStorageKey);
  return after;
}

function brandLogoAuditSnapshot(settings: AppSettingsData) {
  return {
    brandLogoUrl: settings.brandLogoUrl,
    brandLogoStorageKey: settings.brandLogoStorageKey,
    brandLogoMimeType: settings.brandLogoMimeType,
  };
}

/**
 * Cancella il vecchio oggetto senza far fallire l'operazione: le impostazioni
 * sono già aggiornate e non puntano più lì. Un file rimasto sullo storage è
 * spazio da recuperare, non un errore da mostrare a chi ha appena cambiato
 * logo.
 */
async function deleteLogoObject(
  provider: { delete: (key: string) => Promise<void> },
  key: string | null,
): Promise<void> {
  if (!key) return;
  try {
    await provider.delete(key);
  } catch (error) {
    console.error("[settings] cancellazione vecchio logo fallita:", error);
  }
}
