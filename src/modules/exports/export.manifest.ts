/**
 * Il documento del formato 1 dell'archivio di esportazione.
 *
 * Lo zip contiene `manifest.json`, `dump.backup` (pg_dump -Fc) e `files/`. Il
 * formato lo detta il desktop (`desktop/src-tauri/src/export.rs`, funzione
 * `manifest` e test `manifest_*`; `desktop/scripts/check-export.mjs` lo verifica
 * dall'esterno): qui si produce lo stesso manifest, con due differenze volute.
 *
 * - `edition` e' `"team"` (un archivio locale scrive `"local-offline"`): serve a chi
 *   importa per distinguere l'origine. Il validatore accetta entrambe.
 * - `ownerId` e' sempre `"local-owner"`: nel dump l'esportatore e' stato
 *   riscritto con l'id dell'owner locale. Un archivio locale puo' scrivere `null`
 *   (nessun owner attivo) o un altro id, e il validatore lo accetta.
 *
 * Sette chiavi esatte, nessuna in piu' e nessuna in meno: `format`, `edition`,
 * `appVersion`, `lastMigration`, `collation` ({ collate, ctype }), `ownerId`,
 * `createdAt` (RFC 3339 in UTC, al secondo, per esempio `2026-09-25T12:30:15Z`).
 * Un `format` che non e' 1 si rifiuta: l'importatore non indovina i formati
 * futuri.
 */

export const ARCHIVE_FORMAT = 1;
/** Id dell'esportatore dentro l'archivio. */
export const ARCHIVE_OWNER_ID = "local-owner";

export type ArchiveManifest = {
  format: 1;
  edition: "team";
  appVersion: string;
  lastMigration: string;
  collation: { collate: string; ctype: string };
  ownerId: "local-owner";
  createdAt: string;
};

/** Un manifest valido letto da un archivio: puo' venire da un'installazione locale o dal cloud. */
export type ReadArchiveManifest = Omit<ArchiveManifest, "edition" | "ownerId"> & {
  edition: "local-offline" | "team";
  ownerId: string | null;
};

export function buildManifest(input: {
  appVersion: string;
  lastMigration: string;
  collation: { collate: string; ctype: string };
  createdAt: Date;
}): ArchiveManifest {
  // UTC al secondo, come `export.rs`: si toglie la parte decimale di toISOString().
  const createdAt = input.createdAt.toISOString().replace(/\.\d+Z$/, "Z");
  return {
    format: ARCHIVE_FORMAT,
    edition: "team",
    appVersion: input.appVersion,
    lastMigration: input.lastMigration,
    collation: { collate: input.collation.collate, ctype: input.collation.ctype },
    ownerId: ARCHIVE_OWNER_ID,
    createdAt,
  };
}

const KEYS = ["appVersion", "collation", "createdAt", "edition", "format", "lastMigration", "ownerId"];
// RFC 3339 in UTC al secondo, con o senza frazione di secondo.
const RFC3339_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?Z$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export function validateArchiveManifest(
  value: unknown,
): { ok: true; manifest: ReadArchiveManifest } | { ok: false; reason: string } {
  const fail = (reason: string) => ({ ok: false as const, reason });
  if (!isObject(value)) return fail("il manifest non e' un oggetto");
  const keys = Object.keys(value).sort();
  const missing = KEYS.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !KEYS.includes(k));
  if (missing.length > 0) return fail(`chiavi mancanti: ${missing.join(", ")}`);
  if (extra.length > 0) return fail(`chiavi non previste: ${extra.join(", ")}`);
  if (value.format !== ARCHIVE_FORMAT) {
    return fail(`formato ${JSON.stringify(value.format)} non supportato (atteso ${ARCHIVE_FORMAT})`);
  }
  if (value.edition !== "local-offline" && value.edition !== "team") {
    return fail(`edizione ${JSON.stringify(value.edition)} non valida`);
  }
  if (!isText(value.appVersion)) return fail("appVersion non e' un testo");
  if (!isText(value.lastMigration)) return fail("lastMigration non e' un testo");
  const collation = value.collation;
  if (
    !isObject(collation) ||
    Object.keys(collation).sort().join() !== "collate,ctype" ||
    !isText(collation.collate) ||
    !isText(collation.ctype)
  ) {
    return fail("collation deve avere esattamente collate e ctype, testi");
  }
  if (value.ownerId !== null && !isText(value.ownerId)) return fail("ownerId deve essere un testo o null");
  const createdAt = value.createdAt;
  const m = typeof createdAt === "string" ? RFC3339_UTC.exec(createdAt) : null;
  if (!m) return fail("createdAt non e' una data RFC 3339 in UTC");
  // Una data come il 31 febbraio, costruita in UTC, slitta: si controlla che non cambi.
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3] || d.getUTCHours() !== +m[4] || d.getUTCMinutes() !== +m[5]) {
    return fail("createdAt non e' una data esistente");
  }
  return {
    ok: true,
    manifest: {
      format: 1,
      edition: value.edition,
      appVersion: value.appVersion,
      lastMigration: value.lastMigration,
      collation: { collate: collation.collate, ctype: collation.ctype },
      ownerId: value.ownerId as string | null,
      createdAt: createdAt as string,
    },
  };
}
