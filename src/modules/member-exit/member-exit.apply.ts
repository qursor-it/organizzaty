import type { PlatformDbClient } from "@/lib/db";
import { eraseUser } from "../account-erasure/erase-user";
import { enqueueErasureEvent } from "../account-erasure/erasure-ledger";
import { orderedExitRules, type ExitRule } from "./member-exit.rules";

/**
 * Applica l'uscita di un membro da un'azienda (C2, Task 13a): la procedura interna, senza conferme ne'
 * esportazione. La usano leaveOrganization e il passo del cron dopo un ripristino.
 *
 * Contratto del registro (member-exit.rules.ts): (1) tutti gli id si calcolano sullo stato iniziale, con i
 * where del registro, prima di qualunque scrittura; (2) si scrive nell'ordine di orderedExitRules usando
 * solo gli id raccolti, mai rivalutando un where; (3) le chiavi dei file delle righe cancellate tornano al
 * chiamante; (4) si tolgono UserModuleAccess e Membership dell'azienda; (5) eraseUser in modalita' tombstone.
 *
 * Il chiamante tiene la transazione (e i lock): un errore a meta' la annulla tutta.
 */
export type MemberExitResult = { storageKeys: string[]; counts: Record<string, number>; revokedInvitations: number; anonymized: boolean };

/** Voci che non si applicano qui: le righe dell'account le gestisce eraseUser, la membership si toglie al passo 4. */
const HANDLED_ELSEWHERE = new Set(["User", "UserProfile", "UserTotp", "TotpRecoveryCode", "PasswordResetToken", "AccountErasureToken", "Invitation"]);

/** Chiave primaria della tabella: tutte hanno "id" tranne CollabDoc. */
const pkOf = (table: string) => (table === "CollabDoc" ? "name" : "id");
const tableOf = (key: string) => (key.includes("/") ? key.split("/")[1]! : key.split(".")[0]!);

function applicable(key: string, rule: ExitRule): boolean {
  if (rule.action === "anonymize") return false;
  if (key.startsWith("Membership.")) return false;
  return !HANDLED_ELSEWHERE.has(key) && !!rule.where;
}

export async function applyMemberExit(
  tx: PlatformDbClient,
  input: { userId: string; organizationId: string; now?: Date },
): Promise<MemberExitResult> {
  const { userId, organizationId } = input;
  const now = input.now ?? new Date();
  const steps = orderedExitRules().filter(([key, rule]) => applicable(key, rule));

  const withFiles = new Set(
    (
      await tx.$queryRawUnsafe<{ table_name: string }[]>(
        `SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'storageKey' AND table_name = ANY($1::text[])`,
        steps.map(([key]) => tableOf(key)),
      )
    ).map((r) => r.table_name),
  );

  // 1) Tutti gli id sullo stato iniziale. FOR UPDATE: una riga toccata da altri nel frattempo non sfugge.
  const picked = new Map<string, { ids: string[]; files: string[] }>();
  for (const [key, rule] of steps) {
    const table = tableOf(key);
    const rows = await tx.$queryRawUnsafe<{ id: string; sk: string | null }[]>(
      `SELECT "${pkOf(table)}" AS id, ${withFiles.has(table) ? `"storageKey"` : "NULL::text"} AS sk FROM "${table}" WHERE ${rule.where} FOR UPDATE`,
      userId,
      organizationId,
    );
    picked.set(key, { ids: rows.map((r) => r.id), files: rows.flatMap((r) => (r.sk ? [r.sk] : [])) });
  }

  // 2) Scritture nell'ordine del registro, con gli id raccolti.
  const counts: Record<string, number> = {};
  const storageKeys: string[] = [];
  for (const [key, rule] of steps) {
    const { ids, files } = picked.get(key)!;
    if (ids.length === 0) continue;
    const table = tableOf(key);
    const target = `"${pkOf(table)}" = ANY($3::text[]) AND "organizationId" = $2 AND $1::text IS NOT NULL`;
    let n: number;
    if (rule.action === "erase" || rule.action === "export_erase") {
      n = await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE ${target}`, userId, organizationId, ids);
      storageKeys.push(...files);
    } else {
      const value = rule.action === "transfer" || rule.to ? rule.to! : "NULL";
      n = await tx.$executeRawUnsafe(`UPDATE "${table}" SET "${rule.column!}" = ${value} WHERE ${target}`, userId, organizationId, ids);
    }
    counts[key] = n;
  }

  // Inviti ancora aperti creati da lui in questa azienda.
  const revoked = await tx.invitation.updateMany({ where: { organizationId, invitedById: userId, status: "pending" }, data: { status: "revoked" } });

  // Inviti accettati da lui in questa azienda: si anonimizzano sempre, anche se l'account resta per un'altra azienda
  // (eraseUser li anonimizza solo quando cancella l'account).
  await tx.invitation.updateMany({ where: { organizationId, acceptedUserId: userId }, data: { email: `ex-${userId}@invalid`.toLowerCase(), name: "Ex membro" } });

  // 4) Permessi per modulo e membership di quell'azienda.
  const memberships = await tx.membership.findMany({ where: { userId, organizationId }, select: { id: true } });
  await tx.userModuleAccess.deleteMany({ where: { organizationId, membershipId: { in: memberships.map((m) => m.id) } } });
  await tx.membership.deleteMany({ where: { userId, organizationId } });

  // 5) L'account.
  const erased = await eraseUser(tx, userId, "tombstone", { leavingOrganizationId: organizationId, now });
  storageKeys.push(...erased.storageKeys);
  // L'evento di uscita c'e' sempre, anche con un'altra membership (eraseUser non cancella): se l'ha accodato lui, stessa chiave, nessun doppione.
  // Per una persona che non c'e' (not_found) niente evento: sarebbe solo rumore nel registro.
  if (erased.reason !== "not_found") await enqueueErasureEvent(tx, { kind: "user", id: userId, mode: "tombstone", organizationId, at: now });

  const keys = [...new Set(storageKeys)];
  if (keys.length > 0) await tx.pendingStorageOp.createMany({ data: keys.map((key) => ({ op: "delete", key })), skipDuplicates: true });
  return { storageKeys: keys, counts, revokedInvitations: revoked.count, anonymized: erased.erased };
}
