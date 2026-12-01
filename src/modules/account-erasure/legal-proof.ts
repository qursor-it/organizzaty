import { createHmac } from "node:crypto";
import { platformDb, type PlatformDbClient } from "@/lib/db";
import { deriveSubkey } from "@/lib/auth/encrypt";
import { normalizeEmail } from "@/lib/email";

/**
 * Prova di accettazione staccata (C2). Quando un account sparisce, le `LegalAcceptance` restano: perdono il
 * legame con la persona (nessuna FK, nessuna email) e si ritrovano solo con l'HMAC dell'email, calcolato con
 * una chiave derivata da EMAIL_ENCRYPTION_KEY (etichetta `legal-proof-v1`). La versione della chiave sta nella
 * riga: una rotazione di EMAIL_ENCRYPTION_KEY rende inconfrontabili le prove vecchie (docs/SECURITY.md).
 */
const LABEL = "legal-proof-v1";
export const LEGAL_PROOF_KEY_VERSION = 1;

function derivedKey(): Buffer {
  return deriveSubkey(LABEL);
}

/** HMAC-SHA256 (esadecimale) dell'email normalizzata come nel resto dell'app (trim e minuscolo). */
export function legalProofHmac(email: string): { hmac: string; keyVersion: number } {
  const hmac = createHmac("sha256", derivedKey()).update(normalizeEmail(email)).digest("hex");
  return { hmac, keyVersion: LEGAL_PROOF_KEY_VERSION };
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

/**
 * Stacca le accettazioni dell'utente: HMAC dell'email (da chiamare PRIMA di cambiarla), versione della chiave,
 * `detachedAt` e `retainUntil`. Idempotente: agisce solo sulle righe con `detachedAt` nullo, cosi' una seconda
 * chiamata (per esempio la cancellazione hard di un tombstone, la cui email e' `ex-<id>@invalid`) non sposta
 * `retainUntil` ne' riscrive l'HMAC. Restituisce le righe toccate.
 */
export async function detachLegalAcceptances(
  tx: PlatformDbClient,
  userId: string,
  email: string,
  retentionMonths: number,
  now: Date,
): Promise<number> {
  const { hmac, keyVersion } = legalProofHmac(email);
  const res = await tx.legalAcceptance.updateMany({
    where: { userId, detachedAt: null },
    data: { emailHmac: hmac, emailHmacKeyVersion: keyVersion, detachedAt: now, retainUntil: addMonths(now, retentionMonths) },
  });
  return res.count;
}

/** Toglie le prove scadute (`retainUntil` < adesso). Le righe senza scadenza non si toccano. */
export async function pruneLegalAcceptances(now: Date = new Date()): Promise<number> {
  const res = await platformDb.legalAcceptance.deleteMany({ where: { retainUntil: { lt: now } } });
  return res.count;
}
