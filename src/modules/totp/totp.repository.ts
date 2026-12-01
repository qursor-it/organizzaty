import type { Prisma } from "@/generated/prisma/client";
import { platformDb, type PlatformDbClient } from "@/lib/db";

/**
 * Solo `platformDb`: `UserTotp` e `TotpRecoveryCode` sono tabelle di sola piattaforma
 * (`hub_app` non ha privilegi) e non hanno azienda. Il segreto esce da qui solo cifrato.
 */

export interface TotpRow {
  secretEncrypted: string;
  confirmedAt: Date | null;
  lastUsedStep: number;
}

export async function findTotp(userId: string): Promise<TotpRow | null> {
  const row = await platformDb.userTotp.findUnique({
    where: { userId },
    select: { secretEncrypted: true, confirmedAt: true, lastUsedStep: true },
  });
  return row ? { ...row, lastUsedStep: Number(row.lastUsedStep) } : null;
}

/**
 * Salva un segreto non confermato al posto di quello eventualmente abbandonato.
 * Ritorna false se esiste gia' un TOTP confermato (o una richiesta concorrente ha vinto).
 */
export async function replaceUnconfirmed(userId: string, secretEncrypted: string): Promise<boolean> {
  try {
    // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
    await platformDb.$transaction([
      platformDb.userTotp.deleteMany({ where: { userId, confirmedAt: null } }),
      platformDb.userTotp.create({ data: { userId, secretEncrypted } }),
    ]);
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return false;
    throw error;
  }
}

/**
 * Conferma il TOTP e salva i codici di recupero, tutto o niente. Ritorna false se la riga
 * non e' piu' "non confermata" o il passo e' stato gia' usato.
 */
export async function confirm(input: { userId: string; step: number; codeHashes: string[]; now: Date }): Promise<boolean> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  return platformDb.$transaction(async (tx) => {
    const claimed = await tx.userTotp.updateMany({
      where: { userId: input.userId, confirmedAt: null, lastUsedStep: { lt: BigInt(input.step) } },
      data: { confirmedAt: input.now, lastUsedStep: BigInt(input.step) },
    });
    if (claimed.count !== 1) return false;
    await tx.totpRecoveryCode.deleteMany({ where: { userId: input.userId } });
    await tx.totpRecoveryCode.createMany({
      data: input.codeHashes.map((codeHash) => ({ userId: input.userId, codeHash })),
    });
    return true;
  });
}

/** `UPDATE ... WHERE lastUsedStep < step`: di due richieste con lo stesso passo ne passa una. */
export async function advanceStep(userId: string, step: number): Promise<boolean> {
  const r = await platformDb.userTotp.updateMany({
    where: { userId, confirmedAt: { not: null }, lastUsedStep: { lt: BigInt(step) } },
    data: { lastUsedStep: BigInt(step) },
  });
  return r.count === 1;
}

/** Consuma un codice di recupero: `UPDATE ... WHERE usedAt IS NULL`, vale una volta sola. */
export async function consumeRecoveryCode(userId: string, codeHash: string, now: Date): Promise<boolean> {
  const r = await platformDb.totpRecoveryCode.updateMany({
    where: { userId, codeHash, usedAt: null, totp: { confirmedAt: { not: null } } },
    data: { usedAt: now },
  });
  return r.count === 1;
}

/** Sostituisce tutti i codici di recupero (anche quelli non usati) con i nuovi. */
export async function replaceRecoveryCodes(userId: string, codeHashes: string[]): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  await platformDb.$transaction([
    platformDb.totpRecoveryCode.deleteMany({ where: { userId } }),
    platformDb.totpRecoveryCode.createMany({ data: codeHashes.map((codeHash) => ({ userId, codeHash })) }),
  ]);
}

/** Quanti codici di recupero non usati restano: solo il numero, mai i codici. */
export async function countUnusedRecoveryCodes(userId: string): Promise<number> {
  return platformDb.totpRecoveryCode.count({ where: { userId, usedAt: null } });
}

/** L'azienda dell'utente (la membership piu' vecchia), se ne ha una: un amministratore puo' non averla. */
export async function organizationOfUserForAudit(userId: string): Promise<string | null> {
  const m = await platformDb.membership.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { organizationId: true },
  });
  return m?.organizationId ?? null;
}

/** Cliente di una transazione su `platformDb` (o `platformDb` stesso). */
export type TotpTx = PlatformDbClient;

/** Transazione su `platformDb`: nessuna azienda da impostare. Il registro dell'azienda NON si scrive qui (si scrive dopo il commit). */
export async function runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  return platformDb.$transaction(fn);
}

/**
 * Cancella il TOTP confermato (i codici di recupero vanno in cascata) e chiude tutte le sessioni
 * dell'utente con `passwordChangedAt`. Ritorna false, senza scrivere niente, se non c'era un TOTP confermato.
 */
export async function deleteConfirmedTotp(userId: string, now: Date, tx: TotpTx = platformDb): Promise<boolean> {
  const removed = await tx.userTotp.deleteMany({ where: { userId, confirmedAt: { not: null } } });
  if (removed.count !== 1) return false;
  await tx.user.update({ where: { id: userId }, data: { passwordChangedAt: now } });
  return true;
}
