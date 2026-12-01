// Potatura dei registri di piattaforma (C2, Task 17c). Si lancia a mano sul server:
//   HUB_PLATFORM_ADMIN_CONFIRM=true node scripts/platform-audit-prune.mjs
// Con DATABASE_URL del proprietario di Postgres (PlatformAuditLog e' append-only per hub_platform) e le credenziali S3 dei file
// (S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION, S3_FORCE_PATH_STYLE).
// Toglie le righe di PlatformAuditLog e le OrganizationDeletion `done` piu' vecchie di 24 mesi e gli eventi del registro delle
// cancellazioni (platform/erasures/) piu' vecchi di 24 mesi. Senza la conferma non fa niente.
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createS3Store } from "./db/s3-store.mjs";

export const ERASURES_PREFIX = "platform/erasures/";
export const RETENTION_MONTHS = 24;

/**
 * @param {pg.Client} db connesso con il proprietario
 * @param {{ listKeys(prefix: string): AsyncIterable<string>, get(key: string): Promise<Buffer>, delete(key: string): Promise<void> } | null} storage
 */
export async function prunePlatformRegistries(db, storage, { now = new Date(), log = console.log } = {}) {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
  const audit = await db.query(`DELETE FROM "PlatformAuditLog" WHERE "createdAt" < $1`, [cutoff]);
  const deletions = await db.query(`DELETE FROM "OrganizationDeletion" WHERE "state" = 'done' AND "completedAt" < $1`, [cutoff]);
  let events = 0;
  let skipped = 0;
  if (storage) {
    for await (const key of storage.listKeys(ERASURES_PREFIX)) {
      let at;
      try {
        at = new Date(JSON.parse((await storage.get(key)).toString("utf8"))?.at);
      } catch {
        skipped += 1; // illeggibile o non raggiungibile: non si tocca
        continue;
      }
      if (Number.isNaN(at.getTime())) {
        skipped += 1;
        continue;
      }
      if (at >= cutoff) continue;
      await storage.delete(key);
      events += 1;
    }
  }
  log(`Potatura (prima del ${cutoff.toISOString()}): ${audit.rowCount} righe di PlatformAuditLog, ${deletions.rowCount} cancellazioni di aziende, ${events} eventi del registro${skipped ? `, ${skipped} eventi saltati (illeggibili o non raggiungibili)` : ""}.`);
  return { audit: audit.rowCount, deletions: deletions.rowCount, events };
}

async function main() {
  if (process.env.HUB_PLATFORM_ADMIN_CONFIRM !== "true") {
    console.error("Rifiuto di procedere: imposta HUB_PLATFORM_ADMIN_CONFIRM=true esplicitamente.");
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL (proprietario) mancante");
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await prunePlatformRegistries(db, await createS3Store());
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
