import { platformDb } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";

/**
 * Solo `platformDb`: `PasswordResetToken` non ha azienda e `hub_app` non ha privilegi
 * sulla tabella; `User` e' globale. Nessuna scrittura d'azienda, quindi il recupero
 * funziona anche con l'azienda bloccata.
 */

export interface ResetCandidate {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  deletedAt: Date | null;
  isServiceAccount: boolean;
}

/** L'utente con questa email (forma canonica, ricerca esatta), qualunque sia il suo stato. */
export async function findCandidateByEmail(email: string): Promise<ResetCandidate | null> {
  return platformDb.user.findFirst({
    where: { email: normalizeEmail(email) },
    select: { id: true, name: true, email: true, isActive: true, deletedAt: true, isServiceAccount: true },
  });
}

/** Annulla i token ancora validi dell'utente e ne crea uno nuovo, in una transazione. */
export async function replaceTokens(input: {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  now: Date;
}): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  await platformDb.$transaction([
    platformDb.passwordResetToken.updateMany({
      where: { userId: input.userId, usedAt: null },
      data: { usedAt: input.now },
    }),
    platformDb.passwordResetToken.create({
      data: { userId: input.userId, tokenHash: input.tokenHash, expiresAt: input.expiresAt },
    }),
  ]);
}

/** Il token e' ancora utilizzabile (esiste, non usato, non scaduto) e l'utente puo' reimpostare? */
export async function isTokenUsable(tokenHash: string, now: Date): Promise<boolean> {
  const row = await platformDb.passwordResetToken.findUnique({
    where: { tokenHash },
    select: {
      usedAt: true,
      expiresAt: true,
      user: { select: { isActive: true, deletedAt: true, isServiceAccount: true } },
    },
  });
  return (
    !!row &&
    row.usedAt === null &&
    row.expiresAt > now &&
    row.user.isActive &&
    row.user.deletedAt === null &&
    !row.user.isServiceAccount
  );
}

/**
 * Consuma il token e imposta la password, tutto o niente. Ritorna l'id dell'utente, o null
 * se il token non vale (inesistente, usato, scaduto, utente non piu' abilitato). Il
 * `updateMany` condizionato e' la presa: di due richieste insieme ne passa una.
 */
export async function consumeTokenAndSetPassword(input: {
  tokenHash: string;
  passwordHash: string;
  now: Date;
}): Promise<string | null> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  return platformDb.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({
      where: { tokenHash: input.tokenHash, usedAt: null, expiresAt: { gt: input.now } },
      data: { usedAt: input.now },
    });
    if (claimed.count !== 1) return null;
    const token = await tx.passwordResetToken.findUniqueOrThrow({
      where: { tokenHash: input.tokenHash },
      select: { userId: true },
    });
    const updated = await tx.user.updateMany({
      where: { id: token.userId, isActive: true, deletedAt: null, isServiceAccount: false },
      data: { passwordHash: input.passwordHash, passwordChangedAt: input.now },
    });
    if (updated.count !== 1) return null; // utente non piu' abilitato: il token resta consumato
    await tx.passwordResetToken.updateMany({
      where: { userId: token.userId, usedAt: null },
      data: { usedAt: input.now },
    });
    return token.userId;
  });
}

/** L'azienda dell'utente (la membership piu' vecchia), se ne ha una. */
export async function organizationOfUserForAudit(userId: string): Promise<string | null> {
  const m = await platformDb.membership.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { organizationId: true },
  });
  return m?.organizationId ?? null;
}
