import { platformDb, type PlatformDbClient } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";
import type { InvoicingMode } from "@/generated/prisma/client";
import { findSettings } from "@/modules/platform/organization-create.repository";
import { isDailyCapReached } from "./registration.create";

/**
 * Solo `platformDb`: `PendingRegistration` e' di sola piattaforma (hub_app non ha privilegi) e la ricerca
 * dell'invito pendente vale per qualunque azienda, quindi non ha un'azienda in contesto. Nessuna password,
 * nessun IP: il token si salva solo come hash.
 */

/** Esiste un utente con questa email, in qualsiasi stato (disattivato, eliminato, account macchina)? */
export async function accountExists(email: string): Promise<boolean> {
  const row = await platformDb.user.findUnique({ where: { email: normalizeEmail(email) }, select: { id: true } });
  return row !== null;
}

/** C'e' un invito `pending` non scaduto per questa email, in qualunque azienda? */
export async function hasPendingInvitation(email: string, now: Date): Promise<boolean> {
  const row = await platformDb.invitation.findFirst({
    where: { email: normalizeEmail(email), status: "pending", expiresAt: { gt: now } },
    select: { id: true },
  });
  return row !== null;
}

/**
 * Una riga per indirizzo: una nuova richiesta sostituisce la precedente (token nuovo, dati nuovi,
 * scadenza nuova) e il vecchio link smette di valere perche' il suo hash non esiste piu'.
 */
export async function replacePendingRegistration(input: {
  email: string;
  name: string;
  organizationName: string;
  invoicingMode: InvoicingMode;
  tokenHash: string;
  expiresAt: Date;
  termsVersion: string;
  privacyVersion: string;
  now: Date;
}): Promise<void> {
  const data = {
    name: input.name,
    organizationName: input.organizationName,
    invoicingMode: input.invoicingMode,
    tokenHash: input.tokenHash,
    expiresAt: input.expiresAt,
    termsVersion: input.termsVersion,
    privacyVersion: input.privacyVersion,
    acceptedAt: input.now,
  };
  const email = normalizeEmail(input.email);
  await platformDb.pendingRegistration.upsert({ where: { email }, create: { email, ...data }, update: data });
}

/** La registrazione in attesa con questo hash del token, scaduta o no. Mai il token in chiaro. */
export function findPendingByTokenHash(tokenHash: string) {
  return platformDb.pendingRegistration.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      email: true,
      name: true,
      organizationName: true,
      invoicingMode: true,
      expiresAt: true,
      termsVersion: true,
      privacyVersion: true,
      acceptedAt: true,
    },
  });
}

/**
 * Uso singolo, dentro la transazione che crea l'account: toglie la riga solo se l'hash e' ancora quello e non
 * e' scaduta. Di due conferme insieme la seconda trova 0 righe. Torna se l'ha presa.
 */
export async function takePendingRegistration(
  tx: Pick<PlatformDbClient, "pendingRegistration">,
  id: string,
  tokenHash: string,
  now: Date,
): Promise<boolean> {
  const { count } = await tx.pendingRegistration.deleteMany({ where: { id, tokenHash, expiresAt: { gt: now } } });
  return count === 1;
}

/** Toglie una riga inutilizzabile (l'indirizzo e' gia' preso). Solo se l'hash e' ancora quello: un link nuovo non si tocca. */
export async function deletePendingRegistration(id: string, tokenHash: string): Promise<void> {
  await platformDb.pendingRegistration.deleteMany({ where: { id, tokenHash } });
}

/** Nuovo token e nuova scadenza sulla stessa riga, solo se quella di prima e' scaduta: il vecchio link smette di valere. */
export async function replaceExpiredToken(
  id: string,
  oldTokenHash: string,
  data: { tokenHash: string; expiresAt: Date },
  now: Date,
): Promise<boolean> {
  const { count } = await platformDb.pendingRegistration.updateMany({
    where: { id, tokenHash: oldTokenHash, expiresAt: { lte: now } },
    data,
  });
  return count === 1;
}

/** Toglie le registrazioni in attesa scadute prima di `cutoff` (la pulizia del cron). Torna quante. */
export async function deleteExpiredPendingRegistrations(cutoff: Date): Promise<number> {
  const { count } = await platformDb.pendingRegistration.deleteMany({ where: { expiresAt: { lt: cutoff } } });
  return count;
}

/**
 * Controllo del tetto in sola lettura, senza lock, per rispondere `cap` prima di calcolare bcrypt: chi insiste con un
 * link valido oltre il tetto non costa un hash ne' il lock che serializza le conferme. Stessa query e stessa finestra
 * della transazione di creazione (`isDailyCapReached`), che resta il controllo vero: due conferme insieme possono
 * passare di qui e fermarsi li'. Senza riga di impostazioni lascia decidere alla transazione.
 */
export async function isCapReachedNow(now: Date): Promise<boolean> {
  const settings = await findSettings(platformDb);
  if (!settings) return false;
  return isDailyCapReached(platformDb, settings.registrationDailyCap, now);
}
