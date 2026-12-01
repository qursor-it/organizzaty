import pg from "pg";
import { TEXT_COLUMN_KINDS } from "@/modules/exports/export.rewrite";
import { connect } from "@/modules/exports/export.scratch";
import { IMPORT_ERROR_MESSAGES } from "./import.schema";
import { EXCLUDED_FROM_IMPORT } from "./import.rewrite";
import type { ImportScratch } from "./import.scratch";
import { ImportError } from "./import.types";

/**
 * File dell'importazione: quali chiavi dello storage nomina l'archivio, come
 * diventano chiavi della nuova azienda e quali file dello zip si caricano.
 * Il caricamento e la riscrittura delle righe sono del task successivo, che usa
 * `mapKey` sia prima (upload) sia dentro la transazione (righe): per questo e'
 * pura e deterministica.
 */

export type ArchiveEdition = "local-offline" | "team";

export type KeySource = { table: string; column: string };

const ORG_PREFIX = "org/";

/** Tabelle escluse dalla copia generica ma che nominano file (si fondono a parte): le loro chiavi vanno caricate. */
const GESTITE_A_PARTE = new Set(["UserProfile", "OrganizationSettings"]);

function corrupt(): never {
  throw new ImportError("corrupt", IMPORT_ERROR_MESSAGES.corrupt);
}

/** Stesse regole di `LocalFileStorageProvider.resolve`: niente `\`, `:`, NUL, segmenti vuoti, `.` o `..`. */
function assertSafeKey(key: string): void {
  if (key.length === 0 || /[\\:\0]/.test(key)) corrupt();
  if (key.split("/").some((s) => s === "" || s === "." || s === "..")) corrupt();
}

/** Sotto `org/<nuova>/imports/` stanno gli archivi dei job: un file importato non ci puo' finire. */
const isUnderImports = (mapped: string, newOrgId: string) => mapped.startsWith(`${ORG_PREFIX}${newOrgId}/imports/`);

/**
 * Chiave dell'archivio -> chiave della nuova azienda. `org/<qualunque>/x` diventa
 * `org/<nuova>/x` (anche un'azienda diversa da quella dell'archivio: non si puo'
 * puntare fuori dal prefisso), una chiave senza `org/` (le legacy `quotes/...`)
 * diventa `org/<nuova>/<chiave>`. Chiavi non valide: `corrupt`.
 */
export function mapKey(key: string, newOrgId: string): string {
  assertSafeKey(key);
  assertSafeKey(newOrgId);
  if (newOrgId.includes("/")) corrupt();
  if (!key.startsWith(ORG_PREFIX)) {
    const mapped = `${ORG_PREFIX}${newOrgId}/${key}`;
    if (isUnderImports(mapped, newOrgId)) corrupt();
    return mapped;
  }
  const rest = key.slice(ORG_PREFIX.length).split("/");
  // `org/<x>` o `org/<x>/` senza resto: nessun file da nominare.
  if (rest.length < 2) corrupt();
  const mapped = `${ORG_PREFIX}${newOrgId}/${rest.slice(1).join("/")}`;
  if (isUnderImports(mapped, newOrgId)) corrupt();
  return mapped;
}

/**
 * Le chiavi dello storage nominate dalle righe del temporaneo: le colonne
 * scalari classificate `storageKey` (stessa fonte dell'esportazione) e le chiavi
 * dentro i JSON di `QuoteVersion` (`snapshot.assets.*` e `assetManifest`, come
 * `collectFileRefs`). Deduplicate, vale la prima origine. Del `UserProfile` conta solo quello
 * dell'owner dell'archivio: gli altri profili non vengono importati.
 */
export async function referencedKeys(scratch: ImportScratch, ownerArchiveId: string): Promise<Map<string, KeySource>> {
  const sources: { table: string; column: string; sql: string; params?: unknown[] }[] = [];
  const q = pg.escapeIdentifier;
  for (const [fullName, kind] of Object.entries(TEXT_COLUMN_KINDS)) {
    if (kind !== "storageKey") continue;
    const [table, column] = fullName.split(".");
    if (table in EXCLUDED_FROM_IMPORT && !GESTITE_A_PARTE.has(table)) continue;
    // I profili degli altri utenti non si importano (task 7a): la loro firma non si carica ne' si pretende.
    if (table === "UserProfile") {
      sources.push({ table, column, sql: `SELECT ${q(column)} AS key FROM ${q(table)} WHERE "userId" = $1`, params: [ownerArchiveId] });
      continue;
    }
    sources.push({ table, column, sql: `SELECT ${q(column)} AS key FROM ${q(table)}` });
  }
  for (const name of ["clientLogoKey", "brandLogoKey", "issuerSignatureKey"]) {
    sources.push({
      table: "QuoteVersion",
      column: `snapshot.assets.${name}`,
      sql: `SELECT snapshot->'assets'->>'${name}' AS key FROM "QuoteVersion" WHERE jsonb_typeof(snapshot->'assets') = 'object'`,
    });
  }
  sources.push({
    table: "QuoteVersion",
    column: "assetManifest",
    sql: `SELECT e.value->>'key' AS key FROM "QuoteVersion", jsonb_each(
            CASE WHEN jsonb_typeof("assetManifest") = 'object' THEN "assetManifest" ELSE '{}'::jsonb END) AS e
           WHERE jsonb_typeof(e.value) = 'object'`,
  });
  const out = new Map<string, KeySource>();
  const client = await connect(scratch.url);
  try {
    for (const s of sources) {
      const { rows } = await client.query<{ key: string | null }>(s.sql, s.params);
      for (const { key } of rows) {
        if (key && !out.has(key)) out.set(key, { table: s.table, column: s.column });
      }
    }
  } finally {
    await client.end().catch(() => undefined);
  }
  return out;
}

export type PlannedFile = { key: string; mappedKey: string; size: number; source: KeySource };

export type FilePlan = {
  files: PlannedFile[];
  missingCount: number;
  unreferencedCount: number;
  warnings: string[];
};

/**
 * Cosa caricare: le chiavi nominate che lo zip contiene (con la chiave mappata e
 * la dimensione). Nominate ma assenti: errore `file-missing` in `local-offline`,
 * avviso in `team`. Voci dello zip che nessuna riga nomina: ignorate e contate in
 * un avviso. Le voci di cartella (nome che finisce con `/`) si ignorano.
 */
export function planFiles(opts: {
  fileEntries: { name: string; size: number }[];
  referenced: Map<string, KeySource>;
  edition: ArchiveEdition;
  newOrgId: string;
}): FilePlan {
  const present = new Map<string, number>();
  for (const e of opts.fileEntries) if (!e.name.endsWith("/")) present.set(e.name, e.size);
  const files: PlannedFile[] = [];
  const seenMapped = new Set<string>();
  let missingCount = 0;
  for (const [key, source] of opts.referenced) {
    const mappedKey = mapKey(key, opts.newOrgId);
    const size = present.get(key);
    if (size === undefined) {
      missingCount++;
      continue;
    }
    // Due chiavi diverse dell'archivio sulla stessa chiave nuova: una sovrascriverebbe l'altra.
    if (seenMapped.has(mappedKey)) corrupt();
    seenMapped.add(mappedKey);
    files.push({ key, mappedKey, size, source });
  }
  const warnings: string[] = [];
  if (missingCount > 0) {
    const text = missingCount === 1 ? "1 file mancante nell'archivio" : `${missingCount} file mancanti nell'archivio`;
    if (opts.edition === "local-offline") throw new ImportError("file-missing", `${IMPORT_ERROR_MESSAGES["file-missing"]} (${text}).`);
    warnings.push(text);
  }
  let unreferencedCount = 0;
  for (const name of present.keys()) if (!opts.referenced.has(name)) unreferencedCount++;
  if (unreferencedCount > 0) {
    warnings.push(
      unreferencedCount === 1
        ? "1 file dell'archivio non è usato da nessun dato e non è stato importato"
        : `${unreferencedCount} file dell'archivio non sono usati da nessun dato e non sono stati importati`,
    );
  }
  return { files, missingCount, unreferencedCount, warnings };
}
