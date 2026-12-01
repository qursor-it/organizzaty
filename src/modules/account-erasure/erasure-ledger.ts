/* eslint-disable no-restricted-imports -- scrittura del registro: tabella di sola piattaforma, nessuna azienda in contesto */
import { randomUUID } from "node:crypto";
import { platformDb, type PlatformDbClient } from "@/lib/db";
import { createStorageProvider } from "@/lib/storage";
import { ERASURES_PREFIX } from "@/lib/storage/prefix";
import type { StorageProvider } from "@/lib/storage/types";

/**
 * Registro delle cancellazioni (C2): un evento per ogni azienda o persona cancellata, scritto nello storage
 * sotto `platform/erasures/`, per ripetere le cancellazioni dopo un ripristino da backup. Qui si accoda solo
 * la riga `PendingStorageOp` ("put") nella transazione di chi cancella; dopo il commit `flushErasureEvents` prova subito a scrivere il file e il cron ritenta. Il corpo ha
 * solo id opachi e date: mai email o nomi.
 */
export type ErasureEvent = {
  kind: "organization" | "user";
  id: string;
  mode?: string;
  organizationId?: string;
  at: Date;
};

export async function enqueueErasureEvent(tx: PlatformDbClient, event: ErasureEvent): Promise<void> {
  const at = event.at.toISOString();
  const key = `${ERASURES_PREFIX}${at.replace(/[:.]/g, "-")}-${event.kind}-${event.mode ?? "none"}-${event.id}${event.organizationId ? `-${event.organizationId}` : ""}.json`;
  const body: Record<string, string> = { kind: event.kind, id: event.id, at };
  if (event.mode !== undefined) body.mode = event.mode;
  if (event.organizationId !== undefined) body.organizationId = event.organizationId;
  await tx.$executeRaw`
    INSERT INTO "PendingStorageOp" ("id", "op", "key", "body", "createdAt")
    VALUES (${randomUUID()}, 'put', ${key}, ${JSON.stringify(body)}::jsonb, now())
    ON CONFLICT ("key") DO NOTHING`;
}

/** Prefisso delle chiavi degli eventi scritti all'istante `at` (la chiave comincia con la data). */
export function erasureEventPrefix(at: Date): string {
  return `${ERASURES_PREFIX}${at.toISOString().replace(/[:.]/g, "-")}-`;
}

/**
 * Dopo il commit: prova subito a scrivere nel bucket gli eventi accodati (best effort) e, se riesce, toglie la riga
 * da `PendingStorageOp`. Se fallisce la riga resta e la scrive il passo file-da-togliere del cron. Non lancia mai.
 */
export async function flushErasureEvents(keys: string[], storage?: StorageProvider): Promise<number> {
  let written = 0;
  try {
    const unique = [...new Set(keys)].filter((k) => k.startsWith(ERASURES_PREFIX));
    if (unique.length === 0) return 0;
    const provider = storage ?? createStorageProvider();
    const rows = await platformDb.pendingStorageOp.findMany({ where: { op: "put", key: { in: unique } } });
    for (const row of rows) {
      try {
        if (row.body === null) continue;
        await provider.put(row.key, Buffer.from(JSON.stringify(row.body)), "application/json");
        await platformDb.pendingStorageOp.deleteMany({ where: { id: row.id } });
        written += 1;
      } catch (error) {
        console.error("[erasure-ledger] scrittura immediata non riuscita, resta in coda:", error instanceof Error ? error.message : error);
        break; // il bucket e' lo stesso per tutte: le altre righe le ritenta il cron
      }
    }
  } catch (error) {
    console.error("[erasure-ledger] scrittura immediata non riuscita:", error instanceof Error ? error.message : error);
  }
  return written;
}

/** Come `flushErasureEvents` per tutti gli eventi accodati con l'istante `at` (lo stesso `now` della transazione). */
export async function flushErasureEventsAt(at: Date, storage?: StorageProvider): Promise<number> {
  try {
    const prefix = erasureEventPrefix(at);
    const rows = await platformDb.pendingStorageOp.findMany({ where: { op: "put", key: { startsWith: prefix } }, select: { key: true } });
    return await flushErasureEvents(rows.map((r) => r.key), storage);
  } catch (error) {
    console.error("[erasure-ledger] scrittura immediata non riuscita:", error instanceof Error ? error.message : error);
    return 0;
  }
}
