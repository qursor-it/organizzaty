/* eslint-disable no-restricted-imports, no-restricted-syntax -- passi di piattaforma del cron: tabelle di sola piattaforma, nessuna azienda in contesto */
import { randomUUID } from "node:crypto";
import { platformDb } from "@/lib/db";
import { createStorageProvider } from "@/lib/storage";
import { ERASURES_PREFIX } from "@/lib/storage/prefix";
import { flushErasureEventsAt } from "@/modules/account-erasure/erasure-ledger";
import { eraseUser } from "@/modules/account-erasure/erase-user";
import { pruneLegalAcceptances } from "@/modules/account-erasure/legal-proof";
import { applyMemberExit } from "@/modules/member-exit/member-exit.apply";
import { recordPlatformAudit } from "@/modules/platform/platform-audit";

/**
 * Passi di pulizia del cron (C2): code di piattaforma e prove scadute. Tutti sulle tabelle di sola piattaforma,
 * senza azienda in contesto. Un errore su una riga non ferma le altre.
 */
export const MAX_ATTEMPTS = 5;
const BATCH = 200;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "errore sconosciuto");

export type CleanupResult = { ok?: boolean; detail: string };

/** `PendingStorageOp`: cancellazioni di chiavi ed eventi del registro. Dopo 5 tentativi la riga resta con `lastError`. */
export async function runPendingStorageOps(): Promise<CleanupResult> {
  const ops = await platformDb.pendingStorageOp.findMany({ where: { attempts: { lt: MAX_ATTEMPTS } }, orderBy: { createdAt: "asc" }, take: BATCH });
  const stuck = await platformDb.pendingStorageOp.count({ where: { attempts: { gte: MAX_ATTEMPTS } } });
  if (ops.length === 0) return { detail: `0 operazioni sui file${stuck ? `, ${stuck} ferme dopo ${MAX_ATTEMPTS} tentativi` : ""}`, ok: stuck === 0 };
  const storage = createStorageProvider();
  let done = 0;
  const failed: string[] = [];
  for (const op of ops) {
    try {
      if (op.op === "delete") {
        // Guardia di profondita': mai una chiave vuota o del registro di piattaforma.
        if (!op.key.trim() || op.key.startsWith("platform/")) throw new Error("chiave da cancellare non ammessa");
        await storage.deleteMany([op.key]);
      } else if (op.op === "put") {
        if (!op.key.startsWith(ERASURES_PREFIX)) throw new Error("chiave da scrivere fuori dal registro delle cancellazioni");
        if (op.body === null) throw new Error("evento del registro senza corpo");
        await storage.put(op.key, Buffer.from(JSON.stringify(op.body)), "application/json");
      } else throw new Error(`operazione sconosciuta: ${op.op}`);
      await platformDb.pendingStorageOp.deleteMany({ where: { id: op.id } });
      done += 1;
    } catch (e) {
      await platformDb.pendingStorageOp.updateMany({ where: { id: op.id }, data: { attempts: { increment: 1 }, lastError: messageOf(e).slice(0, 500) } });
      failed.push(`${op.id}: ${messageOf(e)}`);
    }
  }
  const head = `${done} operazioni sui file eseguite${stuck ? `, ${stuck} ferme dopo ${MAX_ATTEMPTS} tentativi` : ""}`;
  return failed.length ? { ok: false, detail: `${head}; errori: ${failed.join(" | ")}` } : { detail: head };
}

/**
 * `PendingUserErasure`: per `hard` chiama `eraseUser` e accoda i file della persona; per `tombstone` riapplica l'uscita con
 * `applyMemberExit` (Ruling R4), anche se la persona era l'unico owner (allora `account.restore_left_without_owner`).
 */
export async function runPendingUserErasures(now: Date): Promise<CleanupResult> {
  // Le hard prima: i tombstone in testa alla coda non le affamano.
  const open = { attempts: { lt: MAX_ATTEMPTS } };
  const orderBy = [{ createdAt: "asc" as const }, { id: "asc" as const }];
  const hard = await platformDb.pendingUserErasure.findMany({ where: { ...open, mode: "hard" }, orderBy, take: BATCH });
  const others = await platformDb.pendingUserErasure.findMany({ where: { ...open, mode: { not: "hard" } }, orderBy, take: BATCH });
  const stuck = await platformDb.pendingUserErasure.count({ where: { attempts: { gte: MAX_ATTEMPTS } } });
  const rows = [...hard, ...others];
  let erased = 0;
  let exits = 0;
  let waiting = 0;
  const failed: string[] = [];
  for (const row of rows) {
    if (row.mode === "tombstone") {
      try {
        if (!row.organizationId) throw new Error("uscita senza azienda: non si puo' riapplicare");
        const organizationId = row.organizationId;
        let anonymized = false;
        await platformDb.$transaction(async (tx) => {
          // Dopo un ripristino l'unico owner puo' essere proprio chi era uscito: l'uscita si fa comunque, e si segnala.
          const owners = await tx.membership.findMany({
            where: { organizationId, role: "owner", user: { isActive: true, deletedAt: null, isServiceAccount: false } },
            select: { userId: true },
          });
          const onlyOwner = owners.length > 0 && owners.every((o) => o.userId === row.userId);
          anonymized = (await applyMemberExit(tx, { userId: row.userId, organizationId, now })).anonymized;
          if (onlyOwner) {
            console.warn(`[cron] ripristino: l'uscita di ${row.userId} lascia l'azienda ${organizationId} senza owner`);
            await recordPlatformAudit(
              { actor: null, action: "account.restore_left_without_owner", organizationId, entityType: "User", entityId: row.userId },
              tx,
            );
          }
          await tx.pendingUserErasure.deleteMany({ where: { id: row.id } });
        }, { timeout: 30_000 });
        exits += 1;
        if (anonymized) erased += 1;
      } catch (e) {
        await platformDb.pendingUserErasure.updateMany({ where: { id: row.id }, data: { attempts: { increment: 1 }, lastError: messageOf(e).slice(0, 500) } });
        failed.push(`${row.userId}: ${messageOf(e)}`);
      }
      continue;
    }
    if (row.mode !== "hard") {
      waiting += 1;
      console.warn(`[cron] persona da cancellare in modalita' sconosciuta ${row.mode} (${row.userId}): resta in coda`);
      continue;
    }
    try {
      const result = await platformDb.$transaction(async (tx) => {
        const r = await eraseUser(tx, row.userId, "hard", { now });
        for (const key of r.storageKeys) {
          await tx.$executeRaw`INSERT INTO "PendingStorageOp" ("id", "op", "key", "createdAt") VALUES (${randomUUID()}, 'delete', ${key}, now()) ON CONFLICT ("key") DO NOTHING`;
        }
        if (r.erased || r.reason === "not_found") await tx.pendingUserErasure.deleteMany({ where: { id: row.id } });
        return r;
      }, { timeout: 30_000 });
      if (result.erased) erased += 1;
      else if (result.reason !== "not_found") throw new Error(`non cancellata: ${result.reason}`);
    } catch (e) {
      await platformDb.pendingUserErasure.updateMany({ where: { id: row.id }, data: { attempts: { increment: 1 }, lastError: messageOf(e).slice(0, 500) } });
      failed.push(`${row.userId}: ${messageOf(e)}`);
    }
  }
  // Un solo giro di scrittura a fine ciclo: con il bucket giu' si prova una volta, non una per riga.
  await flushErasureEventsAt(now);
  const head = `${erased} persone cancellate, ${exits} uscite riapplicate, ${waiting} in modalita' sconosciuta${stuck ? `, ${stuck} ferme dopo ${MAX_ATTEMPTS} tentativi` : ""}`;
  return failed.length ? { ok: false, detail: `${head}; errori: ${failed.join(" | ")}` } : { detail: head };
}

export async function runLegalProofPrune(now: Date): Promise<CleanupResult> {
  return { detail: `${await pruneLegalAcceptances(now)} prove di accettazione scadute tolte` };
}

/** Solo osserva: account senza azienda (esclusi amministratori, macchina e anonimizzati). Non cancella mai. */
export async function observeAccountsWithoutOrganization(): Promise<CleanupResult> {
  const users = await platformDb.user.findMany({
    where: { memberships: { none: {} }, platformAdmin: null, isServiceAccount: false, erasedAt: null },
    select: { id: true },
    take: BATCH,
  });
  if (users.length) console.warn(`[cron] ${users.length} account senza azienda: ${users.map((u) => u.id).join(", ")}`);
  return { detail: `${users.length} account senza azienda (nessuno cancellato)` };
}
