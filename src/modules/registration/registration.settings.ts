import type { PlatformDbClient } from "@/lib/db";
import { isMailConfigured } from "@/modules/mailer/mailer.service";
import { publicAppUrlOk } from "@/lib/app-url";
import { isHttpsUrl } from "@/lib/https-url";
import * as subscriptionRepo from "@/modules/subscriptions/subscription.repository";

/**
 * Stato della registrazione aperta (C1), sempre letto dal database: niente cache, cosi' lo spegnimento
 * dal pannello vale alla richiesta dopo. L'interruttore si accende solo
 * con le precondizioni a posto; `assertRegistrationOpen` le ricontrolla a ogni chiamata, quindi se una
 * cade dopo l'accensione (SMTP tolto, fascia rimessa provvisoria) le registrazioni si chiudono da sole.
 */

export type RegistrationKind = "email";

export interface LegalLink {
  url: string;
  version: string;
}

export interface RegistrationState {
  email: boolean;
  dailyCap: number;
  terms: LegalLink | null;
  privacy: LegalLink | null;
}

/** La registrazione e' chiusa: interruttore spento o precondizione mancante. Il messaggio e' generico. */
export class RegistrationClosedError extends Error {
  constructor() {
    super("Registrazione non disponibile");
    this.name = "RegistrationClosedError";
  }
}

const DEFAULT_CAP = 20;

type Row = NonNullable<Awaited<ReturnType<typeof subscriptionRepo.findPlatformSettings>>>;

const legal = (url: string | null, version: string | null): LegalLink | null =>
  url && version ? { url, version } : null;

/** Come per i testi legali, un indirizzo scritto con http nel database non vale come "a posto". */
const legalOk = (url: string | null, version: string | null): boolean => !!url && !!version && isHttpsUrl(url);

function stateOf(row: Row | null): RegistrationState {
  if (!row) return { email: false, dailyCap: DEFAULT_CAP, terms: null, privacy: null };
  return {
    email: row.registrationOpen,
    dailyCap: row.registrationDailyCap,
    terms: legal(row.termsUrl, row.termsVersion),
    privacy: legal(row.privacyUrl, row.privacyVersion),
  };
}

async function prerequisitesOf(kind: RegistrationKind, row: Row | null, client?: PlatformDbClient): Promise<string[]> {
  if (!row) return ["Impostazioni di piattaforma mancanti"];
  const missing: string[] = [];
  if (!isMailConfigured()) missing.push("Posta in uscita non configurata (SMTP)");
  if (!publicAppUrlOk()) missing.push("Indirizzo pubblico dell'app mancante o non valido: serve APP_URL con https e un nome pubblico, non localhost");
  if (!legalOk(row.termsUrl, row.termsVersion)) missing.push("Indirizzo e versione dei termini di servizio");
  if (!legalOk(row.privacyUrl, row.privacyVersion)) missing.push("Indirizzo e versione dell'informativa privacy");
  const plan = await subscriptionRepo.findPlanByKey(row.defaultPlanKey, client);
  if (!plan) missing.push(`La fascia di prova "${row.defaultPlanKey}" non esiste`);
  else if (plan.provisional) missing.push(`La fascia di prova "${plan.name}" ha ancora valori provvisori`);
  return missing;
}

/** Interruttori, tetto e testi legali, dal database a ogni chiamata. */
export async function getRegistrationState(client?: PlatformDbClient): Promise<RegistrationState> {
  return stateOf(await subscriptionRepo.findPlatformSettings(client));
}

/** Cio' che manca per accendere l'interruttore; vuoto = tutto a posto. */
export async function registrationPrerequisites(kind: RegistrationKind, client?: PlatformDbClient): Promise<string[]> {
  return prerequisitesOf(kind, await subscriptionRepo.findPlatformSettings(client), client);
}

/** Lancia `RegistrationClosedError` se l'interruttore e' spento o manca una precondizione: da chiamare a ogni richiesta e a ogni conferma. */
export async function assertRegistrationOpen(kind: RegistrationKind): Promise<void> {
  const row = await subscriptionRepo.findPlatformSettings();
  const state = stateOf(row);
  if (!state.email) throw new RegistrationClosedError();
  if ((await prerequisitesOf(kind, row)).length > 0) throw new RegistrationClosedError();
}

/** Come `assertRegistrationOpen`, ma risponde vero o falso: per le pagine che mostrano o nascondono il link. */
export async function isRegistrationOpen(kind: RegistrationKind = "email"): Promise<boolean> {
  try {
    await assertRegistrationOpen(kind);
    return true;
  } catch (error) {
    if (error instanceof RegistrationClosedError) return false;
    throw error;
  }
}
