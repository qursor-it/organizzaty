import type { PlatformDbClient } from "@/lib/db";
import { organizationKeyPrefix } from "@/lib/storage";
import type { StorageProvider } from "@/lib/storage/types";

/**
 * File dell'azienda da cancellare (C2). Tre pezzi: le chiavi senza prefisso
 * `org/` che le righe nominano (le piu' vecchie, che `listKeys` non vede),
 * la cancellazione e la verifica. Le stesse sorgenti dell'esportazione
 * (`collectFileRefs` in export.files.ts), ma lette sul database vero e sempre
 * con `WHERE "organizationId" = $1` esplicito: il ruolo di piattaforma non ha RLS.
 */

/**
 * Le colonne con una chiave di storage che la raccolta legge. Il test d'integrazione le confronta con
 * quelle di `collectFileRefs` (export.files.ts): una sorgente nuova in uno dei due posti fa fallire il test.
 */
export const FILE_SOURCES = [
  { table: "Attachment", column: "storageKey" },
  { table: "QuotePdf", column: "storageKey" },
  { table: "OrganizationSettings", column: "brandLogoStorageKey" },
  { table: "UserProfile", column: "signatureStorageKey" },
  { table: "QuoteVersion", column: "snapshot.assets" },
  { table: "QuoteVersion", column: "assetManifest" },
  { table: "ExportJob", column: "archiveKey" },
] as const;

/** Una chiave "senza prefisso": ne' `org/` ne' `platform/` (quelle le copre `listKeys` o non sono dell'azienda). */
function isUnprefixed(key: string): boolean {
  const k = key.toLowerCase();
  return !k.startsWith("org/") && !k.startsWith("platform/");
}

/**
 * Le chiavi senza prefisso che le righe di QUESTA azienda nominano: `Attachment`,
 * `QuotePdf`, logo di brand, firme dei membri (`UserProfile` di chi ha una
 * `Membership` qui e nessuna altrove, e non e' amministratore di piattaforma: gli altri hanno un profilo che
 * sopravvive, la fase finale non lo cancella. Chi viene cancellato ha la firma tolta anche dalla coda `PendingStorageOp`: due strade sullo stesso file, idempotenti), `QuoteVersion.snapshot->'assets'` e `assetManifest`,
 * `ExportJob.archiveKey`. Deduplicate. Le chiavi `org/...` non servono: le trova `listKeys`.
 */
export async function collectUnprefixedKeys(client: PlatformDbClient, organizationId: string): Promise<string[]> {
  const queries = await Promise.all([
    client.$queryRaw<{ key: string | null }[]>`SELECT "storageKey" AS key FROM "Attachment" WHERE "organizationId" = ${organizationId}`,
    client.$queryRaw<{ key: string | null }[]>`SELECT "storageKey" AS key FROM "QuotePdf" WHERE "organizationId" = ${organizationId}`,
    client.$queryRaw<{ key: string | null }[]>`SELECT "brandLogoStorageKey" AS key FROM "OrganizationSettings" WHERE "organizationId" = ${organizationId}`,
    client.$queryRaw<{ key: string | null }[]>`
      SELECT p."signatureStorageKey" AS key FROM "UserProfile" p
       WHERE EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = p."userId" AND m."organizationId" = ${organizationId})
         AND NOT EXISTS (SELECT 1 FROM "Membership" o WHERE o."userId" = p."userId" AND o."organizationId" <> ${organizationId})
         AND NOT EXISTS (SELECT 1 FROM "PlatformAdmin" a WHERE a."userId" = p."userId")`,
    client.$queryRaw<{ key: string | null }[]>`
      SELECT snapshot->'assets'->>'clientLogoKey' AS key FROM "QuoteVersion"
       WHERE "organizationId" = ${organizationId} AND jsonb_typeof(snapshot->'assets') = 'object'
      UNION ALL
      SELECT snapshot->'assets'->>'brandLogoKey' FROM "QuoteVersion"
       WHERE "organizationId" = ${organizationId} AND jsonb_typeof(snapshot->'assets') = 'object'
      UNION ALL
      SELECT snapshot->'assets'->>'issuerSignatureKey' FROM "QuoteVersion"
       WHERE "organizationId" = ${organizationId} AND jsonb_typeof(snapshot->'assets') = 'object'`,
    client.$queryRaw<{ key: string | null }[]>`
      SELECT e.value->>'key' AS key FROM "QuoteVersion" v, jsonb_each(
        CASE WHEN jsonb_typeof(v."assetManifest") = 'object' THEN v."assetManifest" ELSE '{}'::jsonb END) AS e
       WHERE v."organizationId" = ${organizationId} AND jsonb_typeof(e.value) = 'object'`,
    client.$queryRaw<{ key: string | null }[]>`SELECT "archiveKey" AS key FROM "ExportJob" WHERE "organizationId" = ${organizationId}`,
  ]);
  const keys = new Set<string>();
  for (const rows of queries) {
    for (const { key } of rows) if (key && isUnprefixed(key)) keys.add(key);
  }
  return [...keys];
}

/** Rifiuta (lancia) una chiave che non e' di questa azienda. Nessuna cancellazione e' ancora partita. */
function assertOwnKey(key: string, prefix: string): void {
  if (key === "" || key.startsWith("/") || key.includes("\\") || key.split("/").some((s) => s === "" || s === "." || s === "..")) {
    throw new Error(`Chiave di storage non valida, non si cancella: "${key}"`);
  }
  if (key.startsWith(prefix)) return;
  if (!isUnprefixed(key)) throw new Error(`Chiave di storage non dell'azienda, non si cancella: "${key}"`);
}

/**
 * Cancella i file dell'azienda: tutto cio' che sta sotto `org/<id>/` piu' le
 * `keys` date (quelle senza prefisso lette dalle righe). `deleteMany` non ha
 * guardie, quindi qui si controlla TUTTO prima di cancellare: una chiave sotto
 * un'altra azienda o sotto `platform/` fa lanciare e non si cancella niente.
 * Idempotente: un secondo giro non trova piu' niente e non fallisce.
 */
export async function deleteOrganizationFiles(
  storage: StorageProvider,
  organizationId: string,
  keys: string[],
): Promise<{ deleted: number }> {
  const prefix = organizationKeyPrefix(organizationId);
  for (const key of keys) assertOwnKey(key, prefix);
  const all = new Set(keys);
  for await (const key of storage.listKeys(prefix)) all.add(key);
  if (all.size === 0) return { deleted: 0 };
  return storage.deleteMany([...all]);
}

/** Quanti file restano sotto `org/<id>/`: la verifica finale vuole 0. */
export async function listRemainingFiles(storage: StorageProvider, organizationId: string): Promise<number> {
  let count = 0;
  for await (const key of storage.listKeys(organizationKeyPrefix(organizationId))) if (key) count++;
  return count;
}
