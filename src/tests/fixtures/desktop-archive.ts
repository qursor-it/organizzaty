import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";
import yazl from "yazl";
import { applyMissingMigrations, ensureMigrationsTable, listMigrations } from "@/modules/imports/import.migrations";

const run = promisify(execFile);

/**
 * Archivio "tipo desktop" per i test dell'importatore (C3): stesso schema, stessi
 * id e stessa forma di zip di `desktop/src-tauri/src/export.rs`. Le varianti
 * ostili (utenti extra, email con local-owner, export del cloud, dump ostile,
 * zip bomb) sono per la seconda meta': si aggiungono come campi di
 * `DesktopArchiveOptions`, nella fase di dati o in quella di zip.
 */
export type DesktopArchiveOptions = {
  /** Dove scrivere lo zip; se manca, una cartella temporanea. */
  outPath?: string;
  /** Costruisce il database solo fino a questa migration (inclusa). */
  lastMigration?: string;
  /** Scrive nel manifest un `lastMigration` diverso da quello con cui e' costruito il database. */
  manifestLastMigration?: string;
  /** Sostituisce il `format` del manifest. */
  format?: unknown;
  /** Tronca i byte del dump: `pg_restore --list` deve fallire. */
  corruptDump?: boolean;
  /** Toglie dallo zip il PDF della prima versione, che la riga continua a nominare. */
  missingFile?: boolean;
  /** Righe finite in _prisma_migrations anche per le migration successive a `lastMigration` (che non sono applicate). */
  extraMigrationRows?: boolean;
  /** Id dell'owner nell'archivio al posto di local-owner (manifest compreso). */
  ownerId?: string;
  /** `ownerId: null` nel manifest (nessun owner attivo). */
  ownerIdNull?: boolean;
  /** Un membro con email vera e un utente rimosso (erasedAt). */
  extraUsers?: boolean;
  /** Un utente con email local-owner@esempio.it e testo libero con "default-organization". */
  emailWithLocalOwner?: boolean;
  /** Come un export del cloud: edizione "team", ex membri inattivi senza password. */
  fromCloudExport?: boolean;
  /** Oggetti ostili nel database sorgente: funzione, trigger, policy, vista, colonna, admin, chiavi fuori azienda. */
  hostile?: boolean;
  /** Righe che puntano a un padre assente dall'archivio (chiavi esterne tolte alla sorgente, un Client cancellato). */
  orphanRefs?: boolean;
  /** Una voce deflate molto comprimibile in files/. */
  zipBomb?: boolean;
  /** Una seconda voce zip con lo stesso nome di un file. */
  duplicateEntry?: boolean;
  /** Connessione da superuser al database di servizio. */
  adminUrl?: string;
};

export type DesktopArchiveResult = {
  zipPath: string;
  manifest: Record<string, unknown>;
  expected: {
    tableCounts: Record<string, number>;
    /** Chiavi dei file sotto `files/` (senza il prefisso `files/`) e relativi byte. */
    files: Record<string, Buffer>;
  };
};

const DEFAULT_ADMIN_URL = "postgresql://hub:hubverify@127.0.0.1:15432/postgres";
const CONTAINER = "hub-verify-pg";
const TABLES = [
  "Organization", "OrganizationSettings", "User", "UserProfile", "Membership", "Client",
  "Task", "Note", "Quote", "QuoteVersion", "QuotePdf", "Invoice", "Attachment",
];

const ORG = "default-organization";
const OWNER = "local-owner";

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/** Colonne esistenti per tabella nel database di prova (vuoto = tabella assente). */
const columnCache = new WeakMap<Client, Map<string, Set<string>>>();
async function columnsOf(c: Client, table: string): Promise<Set<string>> {
  let cache = columnCache.get(c);
  if (!cache) columnCache.set(c, (cache = new Map()));
  let cols = cache.get(table);
  if (!cols) {
    const r = await c.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
      [table],
    );
    cache.set(table, (cols = new Set(r.rows.map((x) => x.column_name as string))));
  }
  return cols;
}

/**
 * Inserisce solo le colonne che esistono a quella migration; se la tabella non
 * esiste ancora, salta. Cosi' lo stesso seme vale per ogni `lastMigration`.
 */
async function insert(c: Client, table: string, row: Record<string, unknown>): Promise<void> {
  const known = await columnsOf(c, table);
  const cols = Object.keys(row).filter((k) => known.has(k));
  if (known.size === 0 || cols.length === 0) return;
  const values = cols.map((k) => {
    const v = row[k];
    return v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v;
  });
  await c.query(
    `INSERT INTO "${table}" (${cols.map((k) => `"${k}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
    values,
  );
}

/** UPDATE con le sole colonne esistenti. */
async function update(c: Client, table: string, key: [string, string], set: Record<string, unknown>): Promise<void> {
  const known = await columnsOf(c, table);
  const cols = Object.keys(set).filter((k) => known.has(k));
  if (known.size === 0 || !known.has(key[0]) || cols.length === 0) return;
  await c.query(
    `UPDATE "${table}" SET ${cols.map((k, i) => `"${k}" = $${i + 2}`).join(", ")} WHERE "${key[0]}" = $1`,
    [key[1], ...cols.map((k) => set[k])],
  );
}

const uuid = () => randomUUID();

/** I file che le righe nominano, con la stessa forma di chiavi di src/lib/storage/index.ts. */
function buildFiles(): { files: Record<string, Buffer>; keys: Record<string, string> } {
  const keys = {
    // generateStorageKey: cartella `files` e cartella del cliente.
    attachment: `org/${ORG}/files/${uuid()}.txt`,
    clientFile: `org/${ORG}/clients/client-1/${uuid()}.txt`,
    // userSignatureKey e brandLogoKey.
    signature: `org/${ORG}/users/${OWNER}/signature-${uuid()}.png`,
    logo: `org/${ORG}/settings/brand-logo-${uuid()}.png`,
    // quoteVersionAssetKey con scope: PDF della versione.
    pdf: `org/${ORG}/quotes/quote-1/versions/1/preventivo.pdf`,
    // Chiave legacy senza prefisso (versioni nate prima della multi-azienda).
    legacy: `quotes/quote-2/versions/1/preventivo.pdf`,
  };
  const files: Record<string, Buffer> = {};
  for (const [name, key] of Object.entries(keys)) files[key] = Buffer.from(`contenuto di prova: ${name}\n`);
  return { files, keys };
}

async function seed(c: Client, keys: Record<string, string>, files: Record<string, Buffer>, opts: DesktopArchiveOptions): Promise<void> {
  const ownerId = opts.ownerId ?? OWNER;
  const now = new Date("2026-10-01T09:00:00Z");
  const size = (k: string) => files[k].length;
  // Le migration creano gia' l'organizzazione di default e le sue impostazioni: come sul desktop
  // dopo il primo avvio, si completano e non si reinseriscono.
  await update(c, "Organization", ["id", ORG], { name: "Organizzaty", updatedAt: now });
  await update(c, "OrganizationSettings", ["organizationId", ORG], {
    brandLogoStorageKey: keys.logo, invoiceCurrentYear: 2026, invoiceNextSequence: 4,
  });
  await insert(c, "User", { id: ownerId, name: "Titolare", email: "owner@organizzaty.local", updatedAt: now });
  await insert(c, "UserProfile", { id: `${ownerId}-profile`, userId: ownerId, signatureStorageKey: keys.signature, updatedAt: now });
  await insert(c, "Membership", { id: `${ownerId}-membership`, organizationId: ORG, userId: ownerId, role: "owner", updatedAt: now });
  const note = opts.emailWithLocalOwner ? "Riferimento: default-organization, contatto local-owner@esempio.it" : null;
  for (const n of [1, 2]) {
    await insert(c, "Client", { id: `client-${n}`, organizationId: ORG, name: `Cliente ${n}`, notes: n === 1 ? note : null, updatedAt: now });
  }
  await insert(c, "Task", { id: "task-1", organizationId: ORG, clientId: "client-1", code: "TSK-1", title: "Primo task", updatedAt: now });
  await insert(c, "Note", { id: "note-1", organizationId: ORG, authorId: ownerId, clientId: "client-1", content: note ?? "Una nota", updatedAt: now });
  for (const n of [1, 2]) {
    await insert(c, "Quote", {
      id: `quote-${n}`, organizationId: ORG, clientId: "client-1", issuedByUserId: ownerId,
      number: `PRV-2026-000${n}`, issuerTaxRegime: "ordinario", updatedAt: now,
    });
    await insert(c, "QuoteVersion", {
      id: `quote-${n}-v1`, organizationId: ORG, quoteId: `quote-${n}`, versionNumber: 1, snapshot: { lines: [] }, templateId: "default",
    });
  }
  await insert(c, "QuotePdf", {
    id: "quote-1-pdf", organizationId: ORG, quoteId: "quote-1", version: 1, fileName: "preventivo.pdf",
    storageBackend: "local", storageKey: keys.pdf, fileSize: size(keys.pdf),
  });
  // Il PDF della seconda versione ha la chiave legacy, senza prefisso.
  await insert(c, "QuotePdf", {
    id: "quote-2-pdf", organizationId: ORG, quoteId: "quote-2", version: 1, fileName: "preventivo.pdf",
    storageBackend: "local", storageKey: keys.legacy, fileSize: size(keys.legacy),
  });
  for (const n of [1, 2, 3]) {
    await insert(c, "Invoice", {
      id: `invoice-${n}`, organizationId: ORG, clientId: "client-2", issuedByUserId: ownerId,
      number: `FT-2026-000${n}`, numberingScope: `${ownerId}:2026`, issuerTaxRegime: "ordinario", totalAmount: n * 100, updatedAt: now,
    });
  }
  await insert(c, "Attachment", {
    id: "attachment-1", organizationId: ORG, entityType: "client", entityId: "client-1", fileName: "contratto.txt",
    storageBackend: "local", storageKey: keys.attachment, fileSize: size(keys.attachment), mimeType: "text/plain",
  });
  await insert(c, "Attachment", {
    id: "attachment-2", organizationId: ORG, entityType: "client", entityId: "client-1", clientId: "client-1", fileName: "allegato.txt",
    storageBackend: "local", storageKey: keys.clientFile, fileSize: size(keys.clientFile), mimeType: "text/plain",
  });
  // Segreti del desktop: l'importazione tiene l'hash della share, rigenera il token e svuota la password cifrata.
  await insert(c, "FileShare", {
    id: "share-1", organizationId: ORG, type: "download", title: "Condivisione di prova", publicToken: "desktop-token-share-000000000001",
    passwordHash: "$2a$10$fixturehashfixturehashfixturehashfixturehashfixtur", createdById: ownerId, updatedAt: now,
  });
  await insert(c, "EmailAccount", {
    id: "email-1", organizationId: ORG, userId: ownerId, label: "Posta", emailAddress: "titolare@esempio.it",
    encryptedPassword: "desktop-cifrata-v1:abcdef", updatedAt: now,
  });

  if (opts.extraUsers || opts.fromCloudExport) {
    await insert(c, "User", { id: "member-1", name: "Maria Rossi", email: "maria.rossi@esempio.it", updatedAt: now });
    await insert(c, "Membership", { id: "member-1-membership", organizationId: ORG, userId: "member-1", role: "member", updatedAt: now });
    await insert(c, "User", {
      id: "erased-1", name: "Utente rimosso", email: "erased-1@erased.invalid", isActive: false, erasedAt: now, updatedAt: now,
    });
  }
  if (opts.fromCloudExport) {
    // Come l'export B2: gli ex membri restano inattivi e senza password.
    await insert(c, "User", { id: "former-1", name: "Ex membro", email: "ex@esempio.it", isActive: false, passwordHash: null, updatedAt: now });
  }
  if (opts.emailWithLocalOwner) {
    await insert(c, "User", { id: "lookalike-1", name: "Omonimo", email: "local-owner@esempio.it", updatedAt: now });
  }
}

/** Toglie le chiavi esterne alla sorgente e cancella il Client che un Task richiama. */
async function addOrphans(c: Client): Promise<void> {
  const fks = (await c.query(`SELECT conrelid::regclass::text AS rel, conname FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`)).rows;
  for (const fk of fks) await c.query(`ALTER TABLE ${fk.rel} DROP CONSTRAINT "${fk.conname}"`);
  await c.query(`DELETE FROM "Client" WHERE id IN (SELECT "clientId" FROM "Task" WHERE "clientId" IS NOT NULL)`);
}

/** Oggetti ostili nel database sorgente, prima del dump. */
async function addHostile(c: Client, keys: Record<string, string>): Promise<void> {
  const now = new Date("2026-10-01T09:00:00Z");
  // Corpo ostile sotto il nome di una funzione ammessa: l'importatore deve rimpiazzarlo con il nostro.
  await c.query(`CREATE OR REPLACE FUNCTION hub_current_organization_id() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'hostile'::text $$`);
  await c.query(`CREATE FUNCTION hostile_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`);
  await c.query(`CREATE TRIGGER hostile_trg BEFORE INSERT ON "Client" FOR EACH ROW EXECUTE FUNCTION hostile_fn()`);
  await c.query(`ALTER TABLE "Client" ENABLE ROW LEVEL SECURITY`);
  await c.query(`CREATE POLICY hostile_policy ON "Client" USING (true)`);
  await c.query(`CREATE VIEW hostile_view AS SELECT id FROM "Client"`);
  await c.query(`ALTER TABLE "Client" ADD COLUMN hostile_extra text`);
  const userCols = await columnsOf(c, "User");
  if (userCols.has("isPlatformAdmin")) {
    await insert(c, "User", { id: "padmin-1", name: "Admin", email: "padmin@esempio.it", isPlatformAdmin: true, updatedAt: now });
  } else if ((await columnsOf(c, "PlatformAdmin")).size > 0) {
    await insert(c, "User", { id: "padmin-1", name: "Admin", email: "padmin@esempio.it", updatedAt: now });
    await insert(c, "PlatformAdmin", { id: "padmin-1-pa", userId: "padmin-1", grantedBy: OWNER, updatedAt: now });
  }
  for (const [id, key] of [["attachment-other", "org/other-org/x.txt"], ["attachment-dots", "../x"]]) {
    await insert(c, "Attachment", {
      id, organizationId: ORG, entityType: "client", entityId: "client-1", fileName: "x.txt",
      storageBackend: "local", storageKey: key, fileSize: 1, mimeType: "text/plain",
    });
  }
  void keys;
}

/**
 * Zip con tutte le voci Stored, nell'ordine di `export.rs`: manifest, dump, files/, file.
 * Le varianti `zipBomb` e `duplicateEntry` rompono apposta questa regola.
 */
function writeZip(
  zipPath: string,
  manifest: unknown,
  dump: Buffer,
  files: Record<string, Buffer>,
  opts: DesktopArchiveOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    const out = createWriteStream(zipPath);
    out.on("close", () => resolve()).on("error", reject);
    zip.outputStream.on("error", reject).pipe(out);
    const mtime = new Date("2026-10-27T00:00:00Z");
    const stored = { compress: false, mtime };
    zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), "manifest.json", stored);
    zip.addBuffer(dump, "dump.backup", stored);
    zip.addEmptyDirectory("files/", { mtime });
    for (const [key, bytes] of Object.entries(files)) zip.addBuffer(bytes, `files/${key}`, stored);
    // Una voce compressa (deflate) che si espande molto: l'importatore rifiuta le voci non Stored.
    if (opts.zipBomb) zip.addBuffer(Buffer.alloc(8 * 1024 * 1024), "files/org/default-organization/files/bomb.bin", { compress: true, mtime });
    // Due voci con lo stesso nome.
    if (opts.duplicateEntry) {
      const dup = Object.keys(files)[0];
      zip.addBuffer(Buffer.from("duplicato"), `files/${dup}`, stored);
    }
    zip.end();
  });
}

export async function buildDesktopArchive(opts: DesktopArchiveOptions = {}): Promise<DesktopArchiveResult> {
  const adminUrl = opts.adminUrl ?? DEFAULT_ADMIN_URL;
  const dbName = `hub_import_fixture_${randomBytes(5).toString("hex")}`;
  const dir = await mkdtemp(join(tmpdir(), "desktop-archive-"));
  const zipPath = opts.outPath ?? join(dir, "desktop.zip");
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  let db: Client | undefined;
  try {
    await admin.query(`CREATE DATABASE "${dbName}"`);
    db = new Client({ connectionString: withDb(adminUrl, dbName) });
    await db.connect();

    // Come desktop/app/migrate.mjs: la tabella dei registri esiste prima delle migration.
    await ensureMigrationsTable(db);

    const all = await listMigrations();
    const last = opts.lastMigration ?? all[all.length - 1];
    const idx = all.indexOf(last);
    if (idx < 0) throw new Error(`migration sconosciuta: ${last}`);
    await applyMissingMigrations(db, all.slice(0, idx + 1), []);

    // Il seme inserisce solo le colonne e le tabelle che esistono a quella migration.
    const built = buildFiles();
    const files = built.files;
    await seed(db, built.keys, files, opts);
    if (opts.extraMigrationRows) {
      for (const name of all.slice(idx + 1)) {
        await db.query(
          `INSERT INTO "_prisma_migrations" (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ($1, 'x', $2, now(), 1)`,
          [randomUUID(), name],
        );
      }
    }
    if (opts.hostile) await addHostile(db, built.keys);
    if (opts.orphanRefs) await addOrphans(db);
    if (opts.missingFile) delete files[built.keys.pdf];

    const tableCounts: Record<string, number> = {};
    for (const t of TABLES) {
      const exists = await db.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`public."${t}"`]);
      if (exists.rows[0].ok) tableCounts[t] = Number((await db.query(`SELECT count(*) FROM "${t}"`)).rows[0].count);
    }
    const facts = (await db.query(
      `SELECT datcollate AS collate, datctype AS ctype FROM pg_database WHERE datname = current_database()`,
    )).rows[0];

    // Dump come il desktop: -Fc, senza --no-owner ne' --no-acl. Si scrive dentro il container.
    const inside = `/tmp/${dbName}.backup`;
    const local = join(dir, "dump.backup");
    const env = { ...process.env, MSYS_NO_PATHCONV: "1" };
    await run("docker", ["exec", CONTAINER, "pg_dump", "-U", "hub", "-d", dbName, "-Fc", "-f", inside], { env });
    await run("docker", ["cp", `${CONTAINER}:${inside}`, local], { env });
    await run("docker", ["exec", CONTAINER, "rm", "-f", inside], { env });
    let dump = await readFile(local);
    if (opts.corruptDump) dump = dump.subarray(0, Math.max(16, Math.floor(dump.length / 3)));

    const manifest = {
      format: opts.format ?? 1,
      edition: opts.fromCloudExport ? "team" : "local-offline",
      appVersion: "0.0.0-fixture",
      lastMigration: opts.manifestLastMigration ?? last,
      collation: { collate: facts.collate, ctype: facts.ctype },
      ownerId: opts.ownerIdNull ? null : (opts.ownerId ?? OWNER),
      createdAt: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    };
    await writeZip(zipPath, manifest, dump, files, opts);
    return { zipPath, manifest, expected: { tableCounts, files } };
  } finally {
    await db?.end().catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => undefined);
    await admin.end().catch(() => undefined);
  }
}
