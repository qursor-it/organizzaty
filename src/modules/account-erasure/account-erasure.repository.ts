import { platformDb } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";
import { recordPlatformAudit } from "@/modules/platform/platform-audit";
import { eraseUser } from "./erase-user";
import { flushErasureEventsAt } from "./erasure-ledger";

/**
 * Solo `platformDb`: `AccountErasureToken` non ha azienda e `hub_app` non ha privilegi sulla tabella;
 * `User` e `Membership` si leggono senza azienda in contesto (chi cancella l'account non ne ha una).
 */

export interface ErasureCandidate {
  id: string;
  name: string;
  email: string;
  deletedAt: Date | null;
  erasedAt: Date | null;
  isServiceAccount: boolean;
  isPlatformAdmin: boolean;
  memberships: number;
}

/** L'utente con questa email (forma canonica), con quanto serve a decidere, qualunque sia il suo stato. */
export async function findCandidateByEmail(email: string): Promise<ErasureCandidate | null> {
  const user = await platformDb.user.findFirst({
    where: { email: normalizeEmail(email) },
    select: {
      id: true,
      name: true,
      email: true,
      deletedAt: true,
      erasedAt: true,
      isServiceAccount: true,
      platformAdmin: { select: { userId: true } },
      _count: { select: { memberships: true } },
    },
  });
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    deletedAt: user.deletedAt,
    erasedAt: user.erasedAt,
    isServiceAccount: user.isServiceAccount,
    isPlatformAdmin: !!user.platformAdmin,
    memberships: user._count.memberships,
  };
}

/** Annulla i link ancora validi dell'utente e ne crea uno nuovo, in una transazione. */
export async function replaceTokens(input: { userId: string; tokenHash: string; expiresAt: Date; now: Date }): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  await platformDb.$transaction([
    platformDb.accountErasureToken.updateMany({
      where: { userId: input.userId, usedAt: null },
      data: { usedAt: input.now },
    }),
    platformDb.accountErasureToken.create({
      data: { userId: input.userId, tokenHash: input.tokenHash, expiresAt: input.expiresAt },
    }),
  ]);
}

export type TokenState =
  | { state: "missing" | "used" | "expired" | "not_eligible" }
  | { state: "valid"; userId: string; name: string; email: string; passwordHash: string | null };

/** Lo stato del link. "not_eligible": l'utente nel frattempo ha un'azienda, e' amministratore, macchina o gia' cancellato. */
export async function readToken(tokenHash: string, now: Date): Promise<TokenState> {
  const row = await platformDb.accountErasureToken.findUnique({
    where: { tokenHash },
    select: {
      usedAt: true,
      expiresAt: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          passwordHash: true,
          deletedAt: true,
          erasedAt: true,
          isServiceAccount: true,
          platformAdmin: { select: { userId: true } },
          _count: { select: { memberships: true } },
        },
      },
    },
  });
  if (!row) return { state: "missing" };
  if (row.usedAt) return { state: "used" };
  if (row.expiresAt <= now) return { state: "expired" };
  const u = row.user;
  if (u.deletedAt || u.erasedAt || u.isServiceAccount || u.platformAdmin || u._count.memberships > 0) {
    return { state: "not_eligible" };
  }
  return { state: "valid", userId: u.id, name: u.name, email: u.email, passwordHash: u.passwordHash };
}

class Rollback extends Error {}

/**
 * Consuma il link e cancella l'utente (`hard`), tutto o niente. Ritorna false se il link non vale piu'
 * (preso da un'altra richiesta, scaduto) o se la cancellazione e' rifiutata (azienda comparsa, amministratore):
 * in quel caso la transazione torna indietro e il link resta com'era. L'`updateMany` condizionato e' la presa.
 */
export async function consumeTokenAndErase(input: { tokenHash: string; userId: string; now: Date }): Promise<boolean> {
  try {
    // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
    await platformDb.$transaction(async (tx) => {
      const claimed = await tx.accountErasureToken.updateMany({
        where: { tokenHash: input.tokenHash, userId: input.userId, usedAt: null, expiresAt: { gt: input.now } },
        data: { usedAt: input.now },
      });
      if (claimed.count !== 1) throw new Rollback();
      const result = await eraseUser(tx, input.userId, "hard", { now: input.now });
      if (!result.erased) throw new Rollback();
      // Registro di piattaforma: attore null (nato da un utente), solo id e conteggi, mai email o nome.
      await recordPlatformAudit(
        {
          actor: null,
          action: "account.erased",
          entityType: "User",
          entityId: input.userId,
          after: { origin: "self_service", storageKeys: result.storageKeys.length },
        },
        tx,
      );
      // La firma del profilo: il file si toglie dopo il commit, dalla coda.
      if (result.storageKeys.length > 0) {
        await tx.pendingStorageOp.createMany({ data: result.storageKeys.map((key) => ({ op: "delete", key })), skipDuplicates: true });
      }
    });
    await Promise.race([flushErasureEventsAt(input.now), new Promise((r) => setTimeout(r, 3000))]);
    return true;
  } catch (error) {
    if (error instanceof Rollback) return false;
    throw error;
  }
}
