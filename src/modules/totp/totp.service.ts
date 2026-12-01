import {
  buildOtpAuthUri,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateSecret,
  hmacRecoveryCode,
  normalizeRecoveryCode,
  qrSvg,
  verifyCode,
} from "@/lib/auth/totp";
import { isPlatformAdmin } from "@/lib/platform/platform-admin";
import { withOrganization } from "@/lib/organization-context";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import { ConflictError, NotFoundError, PermissionDeniedError, RateLimitedError, ValidationError } from "@/lib/errors";
import { writeAuditLog } from "@/modules/audit/audit.service";
import type { AuditAction } from "@/modules/audit/audit.types";
import { sendSecurityNotice } from "@/modules/mailer/security-notice";
import * as repo from "./totp.repository";
import { totpCodeSchema, verifyKindSchema } from "./totp.schema";

/**
 * Secondo fattore: obbligatorio per gli amministratori della piattaforma, facoltativo per
 * tutti gli altri utenti. Il segreto sta nel database solo cifrato ed esce una volta, da
 * `beginEnrollment`; i codici di recupero si mostrano una volta e nel database c'è solo il
 * loro HMAC. Niente di tutto questo finisce in log, audit o email.
 */

const USER_LIMIT = 5;
const USER_WINDOW_MS = 5 * 60 * 1000;
const USER_LOCK_MS = 15 * 60 * 1000;
const IP_LIMIT = 30;
const IP_WINDOW_MS = 15 * 60 * 1000;

const userKey = (userId: string) => `totp:user:${userId}`;
const lockKey = (userId: string) => `totp:lock:${userId}`;

export type VerifyResult = { ok: true } | { ok: false; reason: "invalid" | "rate_limited" };

export async function hasConfirmedTotp(userId: string): Promise<boolean> {
  return (await repo.findTotp(userId))?.confirmedAt != null;
}

export interface TotpStatus {
  enabled: boolean;
  /** Quando e' stato confermato; null se spento. */
  since: Date | null;
  unusedRecoveryCodes: number;
  /** Obbligatorio (amministratore della piattaforma): niente "Disattiva". */
  mandatory: boolean;
}

/** Stato del TOTP per la card del Profilo: solo numeri e date, mai il segreto ne' i codici. */
export async function getTotpStatus(userId: string): Promise<TotpStatus> {
  const row = await repo.findTotp(userId);
  const since = row?.confirmedAt ?? null;
  return {
    enabled: since !== null,
    since,
    unusedRecoveryCodes: since !== null ? await repo.countUnusedRecoveryCodes(userId) : 0,
    mandatory: await isPlatformAdmin(userId),
  };
}

/**
 * Limite per utente (5 tentativi in 5 minuti, poi blocco di 15, azzerato dal successo) e per
 * IP (30 in 15 minuti). Si contano i tentativi: chi riesce azzera il contatore, quindi in
 * pratica contano gli errori di fila. Vale anche per i codici di recupero.
 */
async function allowAttempt(userId: string, ip: string | undefined): Promise<boolean> {
  const user = await rateLimit(userKey(userId), USER_LIMIT, USER_WINDOW_MS);
  const byIp = ip ? await rateLimit(`totp:ip:${ip}`, IP_LIMIT, IP_WINDOW_MS) : { ok: true };
  if (!user.ok) {
    // Il primo rifiuto fa partire il blocco di 15 minuti: il contatore si riempie di nuovo
    // con la finestra lunga. La chiave di blocco evita di prolungarlo a ogni tentativo.
    const first = (await rateLimit(lockKey(userId), 1, USER_LOCK_MS)).ok;
    if (first) {
      await rateLimitReset(userKey(userId));
      for (let i = 0; i <= USER_LIMIT; i++) await rateLimit(userKey(userId), USER_LIMIT, USER_LOCK_MS);
    }
  }
  return user.ok && byIp.ok;
}

/** Controlla un codice a 6 cifre contro la riga, senza consumare il passo. */
function checkTotpCode(row: repo.TotpRow, input: string): { ok: true; step: number } | { ok: false } {
  const code = totpCodeSchema.safeParse(input);
  if (!code.success) return { ok: false };
  return verifyCode(decryptSecret(row.secretEncrypted), code.data, row.lastUsedStep, Date.now());
}

async function writeOrganizationAudit(userId: string, action: AuditAction): Promise<void> {
  // Nel registro dell'azienda dell'utente, se ne ha una; senza payload. Un amministratore
  // della piattaforma può non averne: allora resta solo l'email di avviso.
  // Best effort: un registro che non si scrive (anche per un database che cade dopo il commit)
  // non cambia l'esito dell'operazione.
  try {
    const organizationId = await repo.organizationOfUserForAudit(userId);
    if (!organizationId) return;
    await withOrganization(organizationId, () =>
      writeAuditLog({ userId, action, entityType: "User", entityId: userId, channel: "ui" }),
    );
  } catch (error) {
    console.error("[totp] registro non scritto:", error instanceof Error ? error.name : "errore");
  }
}

/**
 * Prepara l'attivazione. Su un TOTP già confermato rifiuta; su una riga non confermata la
 * sovrascrive con un segreto nuovo (chi abbandona l'attivazione non resta con quello vecchio).
 */
export async function beginEnrollment(
  userId: string,
  email: string,
): Promise<{ secret: string; uri: string; qrSvg: string }> {
  const secret = generateSecret();
  const encrypted = encryptSecret(secret); // lancia con un messaggio chiaro se la chiave manca
  if (!(await repo.replaceUnconfirmed(userId, encrypted))) {
    throw new ConflictError("Il secondo fattore è già attivo");
  }
  const uri = buildOtpAuthUri({ secret, email });
  return { secret, uri, qrSvg: await qrSvg(uri) };
}

/** Conferma l'attivazione col primo codice e restituisce i codici di recupero (mostrati una volta). */
export async function confirmEnrollment(
  userId: string,
  code: string,
  opts: { ip?: string } = {},
): Promise<{ recoveryCodes: string[] }> {
  const row = await repo.findTotp(userId);
  if (!row) throw new NotFoundError("Nessuna attivazione in corso");
  if (row.confirmedAt) throw new ConflictError("Il secondo fattore è già attivo");
  if (!(await allowAttempt(userId, opts.ip))) throw new RateLimitedError();

  const checked = checkTotpCode(row, code);
  if (!checked.ok) throw new ValidationError("Codice non valido");

  const recoveryCodes = generateRecoveryCodes();
  const saved = await repo.confirm({
    userId,
    step: checked.step,
    codeHashes: recoveryCodes.map(hmacRecoveryCode),
    now: new Date(),
  });
  if (!saved) throw new ValidationError("Codice non valido");

  await rateLimitReset(userKey(userId));
  // Niente chiusura delle sessioni: chi attiva è dentro con la sua sessione.
  await writeOrganizationAudit(userId, "totp.enabled");
  await sendSecurityNotice(userId, "totp_enabled");
  return { recoveryCodes };
}

/** Verifica il secondo fattore al login: codice dell'app o codice di recupero. Non lancia per input errato. */
export async function verifySecondFactor(
  userId: string,
  input: string,
  kind: "totp" | "recovery",
  opts: { ip?: string } = {},
): Promise<VerifyResult> {
  const parsedKind = verifyKindSchema.safeParse(kind);
  if (!parsedKind.success) return { ok: false, reason: "invalid" };
  if (!(await allowAttempt(userId, opts.ip))) return { ok: false, reason: "rate_limited" };

  const row = await repo.findTotp(userId);
  if (!row || !row.confirmedAt) return { ok: false, reason: "invalid" };

  let valid = false;
  if (kind === "recovery") {
    const normalized = typeof input === "string" ? normalizeRecoveryCode(input) : null;
    valid = normalized !== null && (await repo.consumeRecoveryCode(userId, hmacRecoveryCode(normalized), new Date()));
  } else {
    const checked = checkTotpCode(row, input);
    valid = checked.ok && (await repo.advanceStep(userId, checked.step));
  }
  if (!valid) return { ok: false, reason: "invalid" };
  await rateLimitReset(userKey(userId));
  return { ok: true };
}

/**
 * Genera dieci codici nuovi e invalida i vecchi, previo un codice dell'app valido. Le altre
 * sessioni NON si chiudono (scelta, vedi il report): `passwordChangedAt` è una data per
 * utente e chiuderebbe anche la sessione da cui l'amministratore sta lavorando, quindi i
 * codici nuovi sparirebbero dalla pagina insieme alla sessione.
 */
export async function regenerateRecoveryCodes(
  userId: string,
  input: { code: string },
  opts: { ip?: string } = {},
): Promise<string[]> {
  const result = await verifySecondFactor(userId, input.code, "totp", opts);
  if (!result.ok) {
    if (result.reason === "rate_limited") throw new RateLimitedError();
    throw new ValidationError("Codice non valido");
  }
  const recoveryCodes = generateRecoveryCodes();
  await repo.replaceRecoveryCodes(userId, recoveryCodes.map(hmacRecoveryCode));
  await writeOrganizationAudit(userId, "totp.recovery_regenerated");
  await sendSecurityNotice(userId, "recovery_regenerated");
  return recoveryCodes;
}

/**
 * Disattiva il TOTP di chi e' collegato, con un codice valido (dell'app o di recupero). Non basta
 * la password. La verifica e' `verifySecondFactor`: stesso limite per utente e IP del login.
 * Per gli amministratori della piattaforma il codice e' obbligatorio e questa funzione rifiuta
 * prima di toccare il rate limit. La transazione cancella il TOTP e chiude TUTTE le sessioni
 * (anche quella da cui si disattiva: si rientra con la sola password); il registro dell'azienda
 * (best effort) e l'email partono dopo il commit.
 */
export async function disableTotp(
  userId: string,
  kind: "totp" | "recovery",
  code: string,
  ip?: string,
): Promise<void> {
  if (await isPlatformAdmin(userId)) {
    throw new PermissionDeniedError("Per gli amministratori della piattaforma il codice a due passaggi è obbligatorio");
  }
  const result = await verifySecondFactor(userId, code, kind, { ip });
  if (!result.ok) {
    if (result.reason === "rate_limited") throw new RateLimitedError();
    throw new ValidationError("Codice non valido");
  }
  const removed = await repo.runInTransaction((tx) => repo.deleteConfirmedTotp(userId, new Date(), tx));
  if (!removed) throw new ConflictError("Il codice a due passaggi era già stato disattivato");
  // Dopo il commit, come gli altri audit del TOTP: un registro che non si scrive non annulla la disattivazione.
  await writeOrganizationAudit(userId, "totp.disabled");
  await sendSecurityNotice(userId, "totp_disabled");
}
