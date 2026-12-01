import type { PlatformDbClient } from "@/lib/db";
import { enqueueErasureEvent } from "./erasure-ledger";
import { detachLegalAcceptances } from "./legal-proof";

const DEFAULT_RETENTION_MONTHS = 120;
const EX_MEMBER_NAME = "Ex membro";

export type EraseUserResult = {
  erased: boolean;
  reason?: "platform_admin" | "other_membership" | "not_found";
  /** File dell'utente (la firma): il chiamante li mette in PendingStorageOp ("delete"). */
  storageKeys: string[];
};

/**
 * Toglie i dati personali di un utente (C2). Non fa nulla se e' un amministratore di piattaforma o se ha una
 * Membership in un'azienda diversa da `leavingOrganizationId` (senza: una qualunque). Chi chiama ha gia' tolto
 * la membership dell'azienda che si lascia, oppure la passa in `leavingOrganizationId`.
 * `hard` cancella la riga User (le cascate portano via profilo, TOTP, token); `tombstone` la riscrive anonima.
 * In entrambe stacca le LegalAcceptance PRIMA di cambiare l'email e accoda l'evento del registro.
 */
export async function eraseUser(
  tx: PlatformDbClient,
  userId: string,
  mode: "hard" | "tombstone",
  opts: { leavingOrganizationId?: string; now?: Date } = {},
): Promise<EraseUserResult> {
  const now = opts.now ?? new Date();
  const leaving = opts.leavingOrganizationId;
  // Blocca la riga User prima dei controlli: un invito accettato nello stesso istante non sfugge alla verifica delle membership.
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, profile: { select: { signatureStorageKey: true } } },
  });
  if (!user) return { erased: false, reason: "not_found", storageKeys: [] };
  if (await tx.platformAdmin.findUnique({ where: { userId }, select: { userId: true } })) {
    return { erased: false, reason: "platform_admin", storageKeys: [] };
  }
  const other = await tx.membership.findFirst({
    where: { userId, ...(leaving ? { organizationId: { not: leaving } } : {}) },
    select: { id: true },
  });
  if (other) return { erased: false, reason: "other_membership", storageKeys: [] };
  if (mode === "tombstone" && leaving) {
    // Fallisce chiuso: il tombstone non puo' restare legato alla membership dell'azienda lasciata (colonne personali).
    const still = await tx.membership.findFirst({ where: { userId, organizationId: leaving }, select: { id: true } });
    if (still) throw new Error("eraseUser tombstone: la membership dell'azienda lasciata va tolta prima");
  }

  const storageKeys = user.profile?.signatureStorageKey ? [user.profile.signatureStorageKey] : [];
  const settings = await tx.platformSettings.findUnique({ where: { id: "platform" }, select: { legalAcceptanceRetentionMonths: true } });
  await detachLegalAcceptances(tx, userId, user.email, settings?.legalAcceptanceRetentionMonths ?? DEFAULT_RETENTION_MONTHS, now);

  if (mode === "hard") {
    await tx.user.delete({ where: { id: userId } });
  } else {
    const anonEmail = `ex-${userId}@invalid`.toLowerCase();
    await tx.userProfile.deleteMany({ where: { userId } });
    await tx.userTotp.deleteMany({ where: { userId } });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
    await tx.accountErasureToken.deleteMany({ where: { userId } });
    await tx.invitation.updateMany({ where: { acceptedUserId: userId }, data: { email: anonEmail, name: EX_MEMBER_NAME } });
    await tx.user.update({
      where: { id: userId },
      data: {
        name: EX_MEMBER_NAME,
        email: anonEmail,
        passwordHash: null,
        isActive: false,
        deletedAt: now,
        erasedAt: now,
        erasedFromOrganizationId: leaving ?? null,
        lastLoginAt: null,
        passwordChangedAt: now,
      },
    });
  }

  await enqueueErasureEvent(tx, {
    kind: "user",
    id: userId,
    mode,
    ...(mode === "tombstone" && leaving ? { organizationId: leaving } : {}),
    at: now,
  });
  return { erased: true, storageKeys };
}
