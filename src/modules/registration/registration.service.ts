import { z } from "zod";
import { hashPassword } from "@/lib/auth/password";
import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { withOrganization } from "@/lib/organization-context";
import { rateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { sendMail } from "@/modules/mailer/mailer.service";
import {
  appUrl,
  renderRegistrationConfirm,
  renderRegistrationExistingAccount,
  renderRegistrationPendingInvite,
} from "@/modules/mailer/templates";
import { inTransaction, lockEmail } from "@/modules/platform/organization-create.repository";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { newPasswordSchema } from "@/modules/users/user.schema";
import { isCaptchaEnabled, verifyCaptcha } from "./registration.captcha";
import {
  createSelfRegisteredAccount,
  noteRegistrationCapReached,
  noteRegistrationRequestsCapReached,
  RegistrationCapReachedError,
  RegistrationEmailTakenError,
} from "./registration.create";
import * as repo from "./registration.repository";
import { registrationRequestSchema } from "./registration.schema";
import { assertRegistrationOpen, getRegistrationState, isRegistrationOpen, RegistrationClosedError } from "./registration.settings";

/** Il link di conferma vale 24 ore. */
export const REGISTRATION_TTL_MS = 24 * 60 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Per IP: gli uffici condividono l'indirizzo, quindi il limite e' largo (quello vero e' per email). */
const IP_LIMIT = 10;
/**
 * Per IP al giorno: un IP dentro il limite orario non deve bastare a esaurire da solo il contatore globale (tre volte il
 * tetto). Largo come quello orario per gli uffici che condividono l'indirizzo (20), ma mai oltre un terzo del globale
 * (almeno 1), cosi' anche con un tetto basso un solo IP non lo esaurisce.
 */
const IP_DAY_LIMIT_MAX = 20;
/** Verifiche del CAPTCHA per IP all'ora: ferma le chiamate a vuoto a siteverify. Non dipende dall'email. */
const CAPTCHA_IP_LIMIT = 30;
const EMAIL_HOUR_LIMIT = 3;
const EMAIL_DAY_LIMIT = 6;
/** Richieste al giorno in tutta la piattaforma: tre volte il tetto delle aziende nuove. E' il freno alla posta in uscita. */
const GLOBAL_CAP_FACTOR = 3;

/** Limite giornaliero per IP dato il limite del contatore globale: `min(20, max(1, floor(globale / 3)))`. */
function ipDayLimit(globalLimit: number): number {
  return Math.min(IP_DAY_LIMIT_MAX, Math.max(1, Math.floor(globalLimit / GLOBAL_CAP_FACTOR)));
}
/**
 * Tentativi di conferma: per link (hash del token) e per IP, in 15 minuti. Un link valido non si puo' ripostare
 * all'infinito (bcrypt e lock del tetto), ne' un IP puo' provare molti link. I conti partono solo da un link che
 * esiste: un token a caso non crea chiavi.
 */
const CONFIRM_WINDOW_MS = 15 * 60 * 1000;
const CONFIRM_TOKEN_LIMIT = 5;
const CONFIRM_IP_LIMIT = 20;

/**
 * Per un indirizzo che ha gia' un account o un invito pendente non parte un link di conferma ma l'email che lo
 * spiega (stessa della richiesta). Torna vero se ha gestito il caso (anche senza inviare per mancanza di APP_URL).
 */
async function sendExistingAddressMail(email: string, hasAccount: boolean, hasInvitation: boolean): Promise<boolean> {
  if (hasAccount) {
    const loginUrl = appUrl("/login");
    const resetUrl = appUrl("/password-dimenticata");
    if (!loginUrl || !resetUrl) return true;
    await sendMail({ kind: "registration", to: email, ...renderRegistrationExistingAccount({ loginUrl, resetUrl }) });
    return true;
  }
  if (hasInvitation) {
    await sendMail({ kind: "registration", to: email, ...renderRegistrationPendingInvite() });
    return true;
  }
  return false;
}

/**
 * Chiede la registrazione. Risponde `{ ok: true }` per qualunque indirizzo (nuovo, con un account, con un
 * invito pendente) e anche oltre i limiti: ne' la risposta ne' il suo tempo devono dire se l'indirizzo e'
 * gia' presente. Gli unici altri esiti, `closed`, `invalid` e `captcha`, non dipendono dall'indirizzo ma dallo stato
 * della piattaforma e dai campi. Nel percorso della risposta ci sono solo cose uguali per tutti (interruttori,
 * schema, i tre limiti, le due ricerche); la scrittura della riga e l'invio passano da `defer`, che il
 * chiamante lega a `after()` di Next. Un errore del lavoro differito va nel log, senza token ne' indirizzo.
 */
export async function requestRegistration(
  input: {
    name: unknown;
    email: unknown;
    organizationName: unknown;
    invoicingMode: unknown;
    acceptTerms: unknown;
    captchaToken?: unknown;
    ip: string;
  },
  defer: (work: () => Promise<void>) => void,
): Promise<{ ok: true } | { ok: false; reason: "closed" | "invalid" | "captcha" }> {
  try {
    await assertRegistrationOpen("email");
  } catch (error) {
    if (error instanceof RegistrationClosedError) return { ok: false, reason: "closed" };
    throw error;
  }

  const parsed = registrationRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { name, email, organizationName, invoicingMode } = parsed.data;

  // Il CAPTCHA (se acceso) viene prima dei limiti e di qualunque ricerca sugli account: l'esito non dipende
  // dall'indirizzo e non consuma i contatori. Spento, `verifyCaptcha` torna `true` senza rete.
  // Un contatore a parte, per solo IP, ferma le chiamate a vuoto al provider: oltre il limite stesso esito
  // `captcha` senza rete. I contatori della registrazione, sotto, restano intatti.
  if (isCaptchaEnabled() && !(await rateLimit(`register:captcha:ip:${input.ip}`, CAPTCHA_IP_LIMIT, HOUR_MS)).ok) {
    return { ok: false, reason: "captcha" };
  }
  if (!(await verifyCaptcha(input.captchaToken, input.ip))) return { ok: false, reason: "captcha" };

  const state = await getRegistrationState();
  // I limiti si contano sempre tutti, nell'ordine, anche se uno e' gia' superato: stesso lavoro per tutti.
  const ipHourOk = (await rateLimit(`register:ip:${input.ip}`, IP_LIMIT, HOUR_MS)).ok;
  const globalLimit = state.dailyCap * GLOBAL_CAP_FACTOR;
  const ipDayOk = (await rateLimit(`register:ip:day:${input.ip}`, ipDayLimit(globalLimit), DAY_MS)).ok;
  const emailHourOk = (await rateLimit(`register:email:${email}`, EMAIL_HOUR_LIMIT, HOUR_MS)).ok;
  const emailDayOk = (await rateLimit(`register:email:day:${email}`, EMAIL_DAY_LIMIT, DAY_MS)).ok;
  // Il contatore globale si consuma solo se IP ed email sono passati: altrimenti chi insiste dallo stesso IP o
  // sullo stesso indirizzo chiuderebbe le registrazioni a tutti. Nel caso contrario si conta una chiave fissa
  // senza effetto, cosi' il numero e il costo delle chiamate non cambiano.
  const perCallerOk = ipHourOk && ipDayOk && emailHourOk && emailDayOk;
  const globalOk = (
    await rateLimit(perCallerOk ? "register:global:day" : "register:global:noop", globalLimit, DAY_MS)
  ).ok;
  // Le ricerche si fanno sempre, anche oltre un limite: stesso lavoro per tutti.
  const now = new Date();
  const hasAccount = await repo.accountExists(email);
  const hasInvitation = await repo.hasPendingInvitation(email, now);

  // Contatore globale esaurito da richieste che hanno passato i limiti per chiamante: la risposta resta neutra, ma chi
  // gestisce deve saperlo (una volta al giorno, fuori dal percorso della risposta). Non dipende dall'indirizzo.
  if (perCallerOk && !globalOk) defer(() => noteRegistrationRequestsCapReached());
  if (!perCallerOk || !globalOk) return { ok: true };
  // Le versioni dei testi sono quelle mostrate nel modulo: se mancano la registrazione e' chiusa (gia' controllato).
  const termsVersion = state.terms?.version;
  const privacyVersion = state.privacy?.version;
  if (!termsVersion || !privacyVersion) return { ok: true };

  defer(async () => {
    try {
      if (await sendExistingAddressMail(email, hasAccount, hasInvitation)) return;
      const token = generateToken();
      const url = appUrl(`/registrati/conferma/${token}`);
      if (!url) return;
      const at = new Date();
      await repo.replacePendingRegistration({
        email,
        name,
        organizationName,
        invoicingMode,
        tokenHash: hashToken(token),
        expiresAt: new Date(at.getTime() + REGISTRATION_TTL_MS),
        termsVersion,
        privacyVersion,
        now: at,
      });
      await sendMail({
        kind: "registration",
        to: email,
        ...renderRegistrationConfirm({ name, organizationName, url, expiresInMinutes: REGISTRATION_TTL_MS / 60_000 }),
      });
    } catch (error) {
      console.error("[registration] richiesta non completata:", error instanceof Error ? error.name : "errore");
    }
  });
  return { ok: true };
}

/** Il token del link: 43 caratteri base64url; il tetto evita di calcolare hash di input enormi. */
const tokenSchema = z.string().min(1).max(200);

type PendingRow = NonNullable<Awaited<ReturnType<typeof repo.findPendingByTokenHash>>>;

/** Cerca la riga dall'hash del token. Il token in chiaro non esce da qui: ne' in log ne' in errori. */
async function findPending(rawToken: unknown): Promise<{ row: PendingRow; tokenHash: string } | null> {
  const token = tokenSchema.safeParse(rawToken);
  if (!token.success) return null;
  const tokenHash = hashToken(token.data);
  const row = await repo.findPendingByTokenHash(tokenHash);
  return row ? { row, tokenHash } : null;
}

/** Stato del link per la pagina di conferma. In GET: non consuma e non scrive niente. */
export async function peekRegistration(token: unknown, now: Date = new Date()): Promise<"valid" | "expired" | "invalid"> {
  const found = await findPending(token);
  if (!found) return "invalid";
  return found.row.expiresAt.getTime() > now.getTime() ? "valid" : "expired";
}

export type RegistrationPreview =
  | { state: "valid"; name: string; email: string; organizationName: string }
  | { state: "expired" }
  | { state: "invalid" };

/**
 * Per la pagina di conferma: lo stato del link e, se vale, i tre dati che la pagina mostra (nome, email, azienda).
 * Chi ha il link li ha scelti lui; di un link scaduto o sconosciuto non esce niente. In GET: non scrive niente.
 */
export async function previewRegistration(token: unknown, now: Date = new Date()): Promise<RegistrationPreview> {
  const found = await findPending(token);
  if (!found) return { state: "invalid" };
  const { name, email, organizationName, expiresAt } = found.row;
  if (expiresAt.getTime() <= now.getTime()) return { state: "expired" };
  return { state: "valid", name, email, organizationName };
}

/**
 * Nuovo link per chi ha aperto un link scaduto. Risponde sempre `{ ok: true }`, anche per un token
 * sconosciuto, ancora valido o oltre i limiti: la risposta non dice nulla. Valgono gli stessi limiti per
 * email della richiesta; il lavoro (token nuovo, che sostituisce il vecchio, e invio) passa da `defer`.
 */
export async function resendRegistration(
  token: unknown,
  defer: (work: () => Promise<void>) => void,
  now: Date = new Date(),
): Promise<{ ok: true }> {
  const found = await findPending(token);
  if (!found || found.row.expiresAt.getTime() > now.getTime()) return { ok: true };
  const { row, tokenHash: oldHash } = found;
  // Con l'interruttore spento nessuna scrittura, nemmeno i contatori: la risposta e' la stessa di sempre.
  if (!(await isRegistrationOpen("email"))) return { ok: true };
  // Le ricerche si fanno sempre, prima dei limiti: stesso lavoro per tutti.
  const hasAccount = await repo.accountExists(row.email);
  const hasInvitation = await repo.hasPendingInvitation(row.email, now);
  const hourOk = (await rateLimit(`register:email:${row.email}`, EMAIL_HOUR_LIMIT, HOUR_MS)).ok;
  const dayOk = (await rateLimit(`register:email:day:${row.email}`, EMAIL_DAY_LIMIT, DAY_MS)).ok;
  if (!hourOk || !dayOk) return { ok: true };

  defer(async () => {
    try {
      if (!(await isRegistrationOpen("email"))) return;
      // Nel frattempo l'indirizzo ha un account o un invito vivo: nessun nuovo link, la stessa email della richiesta.
      if (await sendExistingAddressMail(row.email, hasAccount, hasInvitation)) return;
      const fresh = generateToken();
      const url = appUrl(`/registrati/conferma/${fresh}`);
      if (!url) return;
      const at = new Date();
      const replaced = await repo.replaceExpiredToken(
        row.id,
        oldHash,
        { tokenHash: hashToken(fresh), expiresAt: new Date(at.getTime() + REGISTRATION_TTL_MS) },
        at,
      );
      if (!replaced) return;
      await sendMail({
        kind: "registration",
        to: row.email,
        ...renderRegistrationConfirm({ name: row.name, organizationName: row.organizationName, url, expiresInMinutes: REGISTRATION_TTL_MS / 60_000 }),
      });
    } catch (error) {
      console.error("[registration] nuovo link non completato:", error instanceof Error ? error.name : "errore");
    }
  });
  return { ok: true };
}

class RegistrationLinkUsedError extends Error {
  constructor() {
    super("Link gia' usato");
    this.name = "RegistrationLinkUsedError";
  }
}

export type ConfirmRegistrationResult =
  | { ok: true; email: string }
  | { ok: false; reason: "invalid" | "expired" | "weak" | "closed" | "cap" | "email_taken" | "too_many" };

/**
 * Conferma l'email e crea l'account con la password scelta ora. L'interruttore ferma anche le conferme.
 * Una transazione sola: lock dell'email, presa della riga di attesa (uso singolo: di due conferme insieme
 * vince una), creazione di azienda e utente. Con `cap` la transazione non crea niente e la riga di attesa
 * resta; con `email_taken` la riga e' inutilizzabile e si toglie. Una password debole non consuma il link.
 * La sessione non nasce qui: la apre la pagina con il login normale.
 */
export async function confirmRegistration(input: {
  token: unknown;
  password: unknown;
  /** Indirizzo di chi conferma: serve al limite per IP. */
  ip: string;
  /**
   * SOLO PER I TEST: tempo iniettato per provare il tetto del giorno dopo. Sposta anche la scadenza del link, quindi
   * il chiamante di produzione (pagina e azione del 7b) non lo passa mai e non lo prende da input dell'utente.
   */
  now?: Date;
}): Promise<ConfirmRegistrationResult> {
  const now = input.now ?? new Date();
  try {
    await assertRegistrationOpen("email");
  } catch (error) {
    if (error instanceof RegistrationClosedError) return { ok: false, reason: "closed" };
    throw error;
  }
  const password = newPasswordSchema.safeParse(input.password);
  if (!password.success) return { ok: false, reason: "weak" };
  const found = await findPending(input.token);
  if (!found) return { ok: false, reason: "invalid" };
  const { row, tokenHash } = found;
  if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" };

  // Entrambi i contatori si consumano sempre. Il motivo di `too_many` non dice niente dell'indirizzo: chi ha il token lo conosce gia'.
  const tokenOk = (await rateLimit(`register:confirm:${tokenHash}`, CONFIRM_TOKEN_LIMIT, CONFIRM_WINDOW_MS)).ok;
  const ipOk = (await rateLimit(`register:confirm:ip:${input.ip}`, CONFIRM_IP_LIMIT, CONFIRM_WINDOW_MS)).ok;
  if (!tokenOk || !ipOk) return { ok: false, reason: "too_many" };
  // Tetto raggiunto: risposta senza bcrypt. Il controllo vero resta nella transazione, sotto lock.
  if (await repo.isCapReachedNow(now)) {
    await noteRegistrationCapReached(now);
    return { ok: false, reason: "cap" };
  }

  const passwordHash = await hashPassword(password.data);
  let created: { userId: string; organizationId: string };
  try {
    created = await inTransaction(async (tx) => {
      // Stesso ordine dei lock di createSelfRegisteredAccount: prima l'email, poi il tetto.
      await lockEmail(tx, row.email);
      if (!(await repo.takePendingRegistration(tx, row.id, tokenHash, now))) throw new RegistrationLinkUsedError();
      return createSelfRegisteredAccount(tx, {
        name: row.name,
        email: row.email,
        passwordHash,
        organizationName: row.organizationName,
        invoicingMode: row.invoicingMode,
        legal: { terms: row.termsVersion, privacy: row.privacyVersion, acceptedAt: row.acceptedAt, source: "registration" },
        now,
      });
    });
  } catch (error) {
    if (error instanceof RegistrationLinkUsedError) return { ok: false, reason: "invalid" };
    if (error instanceof RegistrationCapReachedError) {
      await noteRegistrationCapReached(now);
      return { ok: false, reason: "cap" };
    }
    if (error instanceof RegistrationEmailTakenError) {
      await repo.deletePendingRegistration(row.id, tokenHash);
      return { ok: false, reason: "email_taken" };
    }
    throw error;
  }

  invalidateEntitlements(created.organizationId);
  // Dopo il commit e best effort: un errore qui non annulla la registrazione.
  try {
    await withOrganization(created.organizationId, () =>
      writeAuditLog({
        userId: created.userId,
        action: "user.registered",
        entityType: "User",
        entityId: created.userId,
        after: { source: "email_confirmation", organizationName: row.organizationName },
      }),
    );
  } catch (error) {
    console.error("[registration] registro dell'azienda non scritto:", error instanceof Error ? error.name : "errore");
  }
  return { ok: true, email: row.email };
}
