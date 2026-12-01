import { randomBytes } from "node:crypto";
import pg from "pg";
import { PERSONAL_COLUMNS } from "./export.privacy";
import { withDeferredForeignKeys } from "./export.scratch";
import { TABLE_CLASSES } from "./export.tables";

/**
 * Riscrittura degli id e neutralizzazione dei segreti, nel database temporaneo.
 *
 * Due modi, scelti dalla forma dell'id (`rewriteMode`):
 * - `substring`: un id nato da `cuid()` (25 caratteri casuali) non compare per
 *   caso nel testo libero, quindi si sostituisce ovunque (HTML, JSON, snapshot,
 *   URL interni) senza elenchi scritti a mano;
 * - `structured`: ogni altro id (`local-owner`, `default-organization`,
 *   `former-...`, quelli scelti con `HUB_SEED_ADMIN_ID`) e' una parola che
 *   compare anche nei testi, e li cambierebbe. Si riscrive solo in posizioni
 *   note: uguaglianza esatta sulle colonne d'id, elementi degli array `*Ids`,
 *   valori sotto le chiavi `id`/`*Id`/`*Ids` dei JSON, attributo `data-id` degli
 *   HTML e prefisso `org/<id>/` delle chiavi dello storage.
 * `TEXT_COLUMN_KINDS` classifica ogni colonna di testo dello schema, cosi' una
 * colonna d'id con un nome insolito non resta fuori in silenzio.
 */

export type RewriteMode = "substring" | "structured";

const CUID = /^c[a-z0-9]{24}$/;

export function rewriteMode(id: string): RewriteMode {
  return CUID.test(id) ? "substring" : "structured";
}

export type RewriteIds = {
  oldOrganizationId: string;
  newOrganizationId: string;
  oldOwnerId: string;
  newOwnerId: string;
};

export type ColumnChange = { table: string; column: string; rows: number };
export type RewriteReport = {
  columnsChanged: ColumnChange[];
  /** Nuovo id di chi occupava `newOwnerId` (regola 1), se c'e' stato. */
  formerOwnerId?: string;
};

const q = (name: string) => pg.escapeIdentifier(name);

// ---------------------------------------------------------------------------
// Registro delle colonne di testo
// ---------------------------------------------------------------------------

export type TextKind = "id" | "html" | "json" | "storageKey" | "free" | "binary";

/**
 * Colonne di testo che NON sono classificate dal solo nome o tipo. Il resto si
 * classifica da `classifyTextColumn`: colonna scalare `id` o `*Id` = "id",
 * array `*Ids` = "id", `json`/`jsonb` = "json". Una colonna di testo che non e'
 * qui e non rientra in quelle regole e' "non classificata": il test fallisce
 * e `rewriteIds` in modo `structured` si rifiuta di andare avanti.
 */
const BY_KIND = {
  id: { CollabDoc: "updatedBy" },
  html: {
    Note: "content",
    Task: "description",
    Comment: "body",
    CalendarEvent: "description",
    Project: "description",
    Quote: "introHtml terms",
    QuoteClause: "bodyHtml",
    QuoteClauseTemplate: "bodyHtml",
    QuoteLine: "descriptionHtml",
    TimelineEvent: "description",
    Notification: "snippet",
    Communication: "body",
  },
  storageKey: {
    Attachment: "storageKey",
    QuotePdf: "storageKey",
    OrganizationSettings: "brandLogoStorageKey",
    UserProfile: "signatureStorageKey",
    ExportJob: "archiveKey",
    ImportJob: "archiveKey",
  },
  binary: { CollabDoc: "state" },
  free: {
    AccountErasureToken: "tokenHash",
    Activity: "notes recurrence title",
    ApiToken: "kind name tokenHash",
    Attachment: "entityType fileName mimeType storageBackend",
    AuditLog: "action channel entityType ipAddress userAgent",
    CalendarEvent: "title externalGuestEmails",
    CallProposal: "description externalGuestEmails externalSelectedSlotIds publicToken title",
    Candidate: "email firstName lastName notes phone position profileUrl source",
    Client: "addressLine1 addressLine2 city country name notes phone postalCode primaryEmail province taxCode vatNumber website",
    ClientContact: "email firstName lastName notes phone role",
    CollabDoc: "contentHash name",
    Comment: "entityType",
    Communication: "fromAddress subject toAddresses",
    EmailAccount: "emailAddress encryptedPassword imapHost label smtpHost",
    Expense: "currency description notes supplierName",
    ExpenseCategory: "color name",
    ExportJob: "error phase",
    ImportJob: "error phase sourceEdition sourceMigration",
    FileFolder: "name",
    FileShare: "description passwordHash publicToken title",
    FileShareSubmission: "message uploaderName",
    FixedCost: "currency description name notes supplierName",
    Interview: "location notes title",
    InterviewRating: "comment",
    Invitation: "email emailError name tokenHash",
    Invoice: "currency issuerTaxRegime notes number numberingScope",
    InvoiceLine: "description title",
    KanbanColumn: "name",
    KanbanWorkspace: "key name",
    LegalAcceptance: "document emailHmac source version",
    Lead: "companyName currency email name notes phone source",
    Membership:
      "addressLine1 addressLine2 bankName city country email iban invoicePrefix logoUrl pec phone postalCode province sdi taxCode vatNumber website",
    MoneyAccount: "currency name notes",
    MoneyMovement: "currency notes reason",
    Note: "color title",
    NoteFolder: "name",
    Notification: "entityType title url",
    Organization: "name signupSource",
    OrganizationDeletion: "lastError origin phase state",
    OrganizationSettings:
      "appDisplayName brandEmail brandLogoMimeType brandLogoUrl brandName brandPhone brandWebsite companyAddressLine1 companyAddressLine2 companyBankName companyCity companyCountry companyIban companyLegalName companyPec companyPostalCode companyProvince companySdi companyTaxCode companyVatNumber dateFormat defaultCurrency disabledModules discordWebhookUrl invoiceDefaultNotes invoiceDefaultPrefix locale quoteFontFamily quoteNumberPrefix timezone",
    PasswordResetToken: "tokenHash",
    PendingRegistration: "email name organizationName privacyVersion termsVersion tokenHash",
    PendingStorageOp: "key lastError op",
    PendingUserErasure: "lastError mode",
    Payment: "currency notes",
    PersonalClient: "email name notes vatOrTaxCode",
    PersonalInvoice: "currency description notes number",
    PersonalTaxPayment: "currency note",
    Plan: "key modules name",
    PlatformAdmin: "grantedBy",
    PlatformAuditLog: "action actorEmail entityType ipAddress reason userAgent",
    PlatformSettings: "defaultPlanKey privacyUrl privacyVersion termsUrl termsVersion",
    Project: "currency name",
    Quote: "currency issuerTaxRegime notes number subject subtitle title",
    QuoteClause: "title",
    QuoteClauseTemplate: "title",
    QuoteLine: "deliverable description subtitle title",
    QuotePdf: "fileName storageBackend",
    RateLimitBucket: "key",
    RecurringIncome: "currency description name notes sourceName",
    Subscription: "modulesOverride note",
    Subtask: "title",
    Tag: "color name",
    TagAssignment: "entityType",
    Task: "code title",
    TaskTimeEntry: "note",
    TotpRecoveryCode: "codeHash",
    TimelineEvent: "entityType title type",
    User: "email name passwordHash",
    UserTotp: "secretEncrypted",
    UserModuleAccess: "module",
    UserProfile: "displayName firstName googleCalendarEmail lastName signatureMimeType signatureUrl",
  },
} satisfies Record<Exclude<TextKind, "json">, Record<string, string>>;

/** "Tabella.colonna" -> tipo, per le colonne che il nome o il tipo non classificano da soli. */
export const TEXT_COLUMN_KINDS: Readonly<Record<string, TextKind>> = (() => {
  const out: Record<string, TextKind> = {};
  for (const [kind, byTable] of Object.entries(BY_KIND)) {
    for (const [table, columns] of Object.entries(byTable)) {
      for (const column of columns.split(" ")) {
        const key = `${table}.${column}`;
        if (key in out) throw new Error(`TEXT_COLUMN_KINDS: ${key} classificata due volte`);
        out[key] = kind as TextKind;
      }
    }
  }
  return out;
})();

export type CatalogColumn = {
  table: string;
  column: string;
  /** scalare di testo, array di testo, json/jsonb o bytea. */
  shape: "scalar" | "array" | "json" | "jsonb" | "bytea";
};

/** Le colonne di testo dello schema `public` (generate, `_prisma_migrations`, tsvector escluse). */
export async function textColumns(client: pg.Client): Promise<CatalogColumn[]> {
  const { rows } = await client.query<{ table_name: string; column_name: string; typname: string }>(
    `SELECT c.relname AS table_name, a.attname AS column_name, t.typname
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_type t ON t.oid = a.atttypid
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
        AND a.attgenerated = '' AND c.relname <> '_prisma_migrations'
        AND t.typname IN ('text', 'varchar', '_text', '_varchar', 'json', 'jsonb', 'bytea')
      ORDER BY c.relname, a.attnum`,
  );
  return rows.map((r) => ({
    table: r.table_name,
    column: r.column_name,
    shape:
      r.typname === "text" || r.typname === "varchar"
        ? "scalar"
        : r.typname === "_text" || r.typname === "_varchar"
          ? "array"
          : (r.typname as "json" | "jsonb" | "bytea"),
  }));
}

const ID_NAME = /(^id$|Id$)/;
const IDS_NAME = /Ids$/;

/** Tipo di una colonna di testo, o `null` se non e' classificata. */
export function classifyTextColumn(c: CatalogColumn): TextKind | null {
  const explicit = TEXT_COLUMN_KINDS[`${c.table}.${c.column}`];
  if (explicit) return explicit;
  if (c.shape === "scalar" && ID_NAME.test(c.column)) return "id";
  if (c.shape === "array" && IDS_NAME.test(c.column)) return "id";
  if (c.shape === "json" || c.shape === "jsonb") return "json";
  return null;
}

/** Colonne di testo senza classificazione (nomi "Tabella.colonna"). */
export function unclassifiedTextColumns(columns: CatalogColumn[]): string[] {
  return columns.filter((c) => classifyTextColumn(c) === null).map((c) => `${c.table}.${c.column}`);
}

/** Voci del registro che non corrispondono a nessuna colonna del catalogo (colonna rinominata o tolta). */
export function staleRegistryEntries(columns: CatalogColumn[]): string[] {
  const live = new Set(columns.map((c) => `${c.table}.${c.column}`));
  return Object.keys(TEXT_COLUMN_KINDS).filter((k) => !live.has(k));
}

// ---------------------------------------------------------------------------
// Funzioni SQL nella sessione (schema pg_temp: spariscono a fine sessione e
// non entrano nel dump)
// ---------------------------------------------------------------------------

const JSON_FUNCTIONS = [
  `CREATE OR REPLACE FUNCTION pg_temp.rw_json(j jsonb, old text, new text, oldp text, newp text, k text DEFAULT NULL)
   RETURNS jsonb LANGUAGE plpgsql AS $f$
   DECLARE r jsonb; kk text; v jsonb; nk text;
   BEGIN
     IF j IS NULL THEN RETURN NULL; END IF;
     CASE jsonb_typeof(j)
       WHEN 'object' THEN
         r := '{}'::jsonb;
         FOR kk, v IN SELECT e.key, e.value FROM jsonb_each(j) e LOOP
           nk := kk;
           IF oldp IS NOT NULL AND left(kk, length(oldp)) = oldp THEN nk := newp || substr(kk, length(oldp) + 1); END IF;
           r := r || jsonb_build_object(nk, pg_temp.rw_json(v, old, new, oldp, newp, kk));
         END LOOP;
         RETURN r;
       WHEN 'array' THEN
         SELECT COALESCE(jsonb_agg(pg_temp.rw_json(e.value, old, new, oldp, newp, k) ORDER BY e.ord), '[]'::jsonb)
           INTO r FROM jsonb_array_elements(j) WITH ORDINALITY AS e(value, ord);
         RETURN r;
       WHEN 'string' THEN
         IF old IS NOT NULL AND k IS NOT NULL AND k ~ '(^id$|Ids?$)' AND (j #>> '{}') = old THEN RETURN to_jsonb(new); END IF;
         IF oldp IS NOT NULL AND left(j #>> '{}', length(oldp)) = oldp THEN RETURN to_jsonb(newp || substr(j #>> '{}', length(oldp) + 1)); END IF;
         RETURN j;
       ELSE RETURN j;
     END CASE;
   END $f$`,
  `CREATE OR REPLACE FUNCTION pg_temp.json_has(j jsonb, old text, oldp text, k text DEFAULT NULL)
   RETURNS boolean LANGUAGE plpgsql AS $f$
   DECLARE kk text; v jsonb;
   BEGIN
     IF j IS NULL THEN RETURN false; END IF;
     CASE jsonb_typeof(j)
       WHEN 'object' THEN
         FOR kk, v IN SELECT e.key, e.value FROM jsonb_each(j) e LOOP
           IF left(kk, length(oldp)) = oldp OR pg_temp.json_has(v, old, oldp, kk) THEN RETURN true; END IF;
         END LOOP;
         RETURN false;
       WHEN 'array' THEN
         RETURN EXISTS (SELECT 1 FROM jsonb_array_elements(j) e WHERE pg_temp.json_has(e.value, old, oldp, k));
       WHEN 'string' THEN
         RETURN (k IS NOT NULL AND k ~ '(^id$|Ids?$)' AND (j #>> '{}') = old) OR left(j #>> '{}', length(oldp)) = oldp;
       ELSE RETURN false;
     END CASE;
   END $f$`,
];

async function createJsonFunctions(client: pg.Client): Promise<void> {
  for (const sql of JSON_FUNCTIONS) await client.query(sql);
}

const regexEscape = (s: string) => s.replace(/[\\^$.|?*+()[\]{}\-/]/g, "\\$&");
const replacementEscape = (s: string) => s.replace(/[\\&]/g, "\\$&");

// ---------------------------------------------------------------------------
// Riscrittura
// ---------------------------------------------------------------------------

type Pair = { oldId: string; newId: string; mode: RewriteMode; org: boolean };

class Changes {
  private map = new Map<string, ColumnChange>();
  add(table: string, column: string, rows: number | null) {
    if (!rows) return;
    const key = `${table}.${column}`;
    const known = this.map.get(key);
    if (known) known.rows += rows;
    else this.map.set(key, { table, column, rows });
  }
  list(): ColumnChange[] {
    return [...this.map.values()];
  }
}

async function substringPass(client: pg.Client, columns: CatalogColumn[], p: Pair, changes: Changes) {
  for (const c of columns) {
    const t = q(c.table);
    const col = q(c.column);
    let res: pg.QueryResult;
    if (c.shape === "scalar") {
      res = await client.query(
        `UPDATE ${t} SET ${col} = replace(${col}, $1, $2) WHERE strpos(${col}, $1) > 0`,
        [p.oldId, p.newId],
      );
    } else if (c.shape === "array") {
      res = await client.query(
        `UPDATE ${t} SET ${col} = ARRAY(SELECT replace(x.v, $1, $2) FROM unnest(${col}) WITH ORDINALITY AS x(v, n) ORDER BY x.n)
          WHERE EXISTS (SELECT 1 FROM unnest(${col}) AS y(v) WHERE strpos(y.v, $1) > 0)`,
        [p.oldId, p.newId],
      );
    } else if (c.shape === "json" || c.shape === "jsonb") {
      res = await client.query(
        `UPDATE ${t} SET ${col} = replace(${col}::text, $1, $2)::${c.shape} WHERE strpos(${col}::text, $1) > 0`,
        [p.oldId, p.newId],
      );
    } else {
      // bytea: l'unica colonna e' CollabDoc.state, in una tabella esclusa (vuota nel temporaneo).
      // Una colonna bytea in una tabella copiata non si riscrive: meglio fermarsi che esportarla.
      if (TABLE_CLASSES[c.table]?.kind !== "excluded") {
        throw new Error(`Colonna bytea ${c.table}.${c.column} in una tabella copiata: non si può riscrivere`);
      }
      continue;
    }
    changes.add(c.table, c.column, res.rowCount);
  }
}

async function structuredPass(client: pg.Client, columns: CatalogColumn[], p: Pair, changes: Changes) {
  const oldPrefix = `org/${p.oldId}/`;
  const newPrefix = `org/${p.newId}/`;
  const htmlFrom = `data-id=(["'])${regexEscape(p.oldId)}\\1`;
  const htmlTo = `data-id=\\1${replacementEscape(p.newId)}\\1`;
  for (const c of columns) {
    const kind = classifyTextColumn(c);
    const t = q(c.table);
    const col = q(c.column);
    let res: pg.QueryResult | null = null;
    if (kind === "id" && c.shape === "scalar") {
      res = await client.query(`UPDATE ${t} SET ${col} = $2 WHERE ${col} = $1`, [p.oldId, p.newId]);
    } else if (kind === "id" && c.shape === "array") {
      res = await client.query(
        `UPDATE ${t} SET ${col} = ARRAY(SELECT CASE WHEN x.v = $1 THEN $2 ELSE x.v END FROM unnest(${col}) WITH ORDINALITY AS x(v, n) ORDER BY x.n)
          WHERE $1 = ANY(${col})`,
        [p.oldId, p.newId],
      );
    } else if (kind === "json") {
      const fn = `pg_temp.rw_json(${col}::jsonb, $1::text, $2::text, $3::text, $4::text)`;
      const cast = c.shape === "json" ? "::json" : "";
      res = await client.query(
        `UPDATE ${t} SET ${col} = ${fn}${cast} WHERE ${col} IS NOT NULL AND ${fn} IS DISTINCT FROM ${col}::jsonb`,
        [p.oldId, p.newId, p.org ? oldPrefix : null, p.org ? newPrefix : null],
      );
    } else if (kind === "html") {
      res = await client.query(
        `UPDATE ${t} SET ${col} = regexp_replace(${col}, $1, $2, 'g') WHERE ${col} ~ $1`,
        [htmlFrom, htmlTo],
      );
    } else if (kind === "storageKey" && p.org) {
      res = await client.query(
        `UPDATE ${t} SET ${col} = $2::text || substr(${col}, length($1::text) + 1) WHERE left(${col}, length($1::text)) = $1::text`,
        [oldPrefix, newPrefix],
      );
    }
    if (res) changes.add(c.table, c.column, res.rowCount);
  }
}

async function rewriteOne(client: pg.Client, columns: CatalogColumn[], p: Pair, changes: Changes) {
  if (p.oldId === p.newId) return;
  if (p.mode === "substring") await substringPass(client, columns, p, changes);
  else await structuredPass(client, columns, p, changes);
}

/**
 * Riscrive gli id nel database temporaneo, in una transazione (con i vincoli
 * delle chiavi esterne differiti: la riscrittura non dipende dall'ordine
 * delle tabelle). Ordine: 1) chi occupa gia' `newOwnerId` passa a
 * `former-<cuid>`; 2) esportatore -> `newOwnerId`; 3) azienda -> `newOrganizationId`.
 * `client` non deve essere in una transazione.
 *
 * ATTENZIONE (prefissi dello storage): questa funzione riscrive anche le
 * chiavi `org/<id>/` nelle colonne e nei JSON. Chi legge i file dallo storage
 * (`collectFileRefs`, task 6) deve farlo PRIMA di chiamarla, perche' dopo le
 * chiavi nel database non sono piu' quelle dello storage.
 */
export async function rewriteIds(client: pg.Client, ids: RewriteIds): Promise<RewriteReport> {
  const columns = await textColumns(client);
  const structuredNeeded = [ids.oldOwnerId, ids.newOwnerId, ids.oldOrganizationId, ids.newOrganizationId].some(
    (i) => rewriteMode(i) === "structured",
  );
  if (structuredNeeded) {
    const missing = unclassifiedTextColumns(columns);
    if (missing.length > 0) {
      throw new Error(`Colonne di testo non classificate in TEXT_COLUMN_KINDS: ${missing.join(", ")}`);
    }
  }

  const changes = new Changes();
  let formerOwnerId: string | undefined;
  await withDeferredForeignKeys(client, async () => {
    await client.query("SET LOCAL lock_timeout = '15s'");
    await createJsonFunctions(client);

    if (ids.oldOwnerId !== ids.newOwnerId) {
      const { rowCount } = await client.query(`SELECT 1 FROM "User" WHERE id = $1`, [ids.newOwnerId]);
      if (rowCount) {
        formerOwnerId = `former-c${randomBytes(12).toString("hex")}`;
        await rewriteOne(
          client,
          columns,
          { oldId: ids.newOwnerId, newId: formerOwnerId, mode: rewriteMode(ids.newOwnerId), org: false },
          changes,
        );
      }
      await rewriteOne(
        client,
        columns,
        { oldId: ids.oldOwnerId, newId: ids.newOwnerId, mode: rewriteMode(ids.oldOwnerId), org: false },
        changes,
      );
    }
    await rewriteOne(
      client,
      columns,
      { oldId: ids.oldOrganizationId, newId: ids.newOrganizationId, mode: rewriteMode(ids.oldOrganizationId), org: true },
      changes,
    );
  });
  return { columnsChanged: changes.list(), formerOwnerId };
}

// ---------------------------------------------------------------------------
// Residuo
// ---------------------------------------------------------------------------

export type ResidueNeedle = { id: string; mode: RewriteMode };

/**
 * Dove compare ancora un id vecchio: per `substring` ovunque nel testo, per
 * `structured` solo nelle posizioni note (le stesse della riscrittura). Deve
 * restituire `[]` dopo `rewriteIds`. Le colonne `bytea` non si guardano qui:
 * `rewriteIds` rifiuta quelle delle tabelle copiate.
 */
export async function findResidue(client: pg.Client, needles: ResidueNeedle[]): Promise<ColumnChange[]> {
  const columns = await textColumns(client);
  if (needles.some((n) => n.mode === "structured")) {
    const missing = unclassifiedTextColumns(columns);
    if (missing.length > 0) throw new Error(`Colonne di testo non classificate in TEXT_COLUMN_KINDS: ${missing.join(", ")}`);
  }
  await createJsonFunctions(client);
  const found = new Changes();
  for (const n of needles) {
    const prefix = `org/${n.id}/`;
    const html = `data-id=(["'])${regexEscape(n.id)}\\1`;
    for (const c of columns) {
      const t = q(c.table);
      const col = q(c.column);
      let where: string | null = null;
      let params: unknown[] = [n.id];
      if (n.mode === "substring") {
        if (c.shape === "scalar") where = `strpos(${col}, $1) > 0`;
        else if (c.shape === "array") where = `EXISTS (SELECT 1 FROM unnest(${col}) AS y(v) WHERE strpos(y.v, $1) > 0)`;
        else if (c.shape === "json" || c.shape === "jsonb") where = `strpos(${col}::text, $1) > 0`;
      } else {
        const kind = classifyTextColumn(c);
        if (kind === "id" && c.shape === "scalar") where = `${col} = $1`;
        else if (kind === "id" && c.shape === "array") where = `$1 = ANY(${col})`;
        else if (kind === "json") {
          where = `pg_temp.json_has(${col}::jsonb, $1::text, $2::text)`;
          params = [n.id, prefix];
        } else if (kind === "html") {
          where = `${col} ~ $1`;
          params = [html];
        } else if (kind === "storageKey") {
          where = `left(${col}, length($1::text)) = $1::text`;
          params = [prefix];
        }
      }
      if (!where) continue;
      const { rows } = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${t} WHERE ${where}`, params);
      found.add(c.table, c.column, Number(rows[0].n));
    }
  }
  return found.list();
}

// ---------------------------------------------------------------------------
// Utenti, dati personali degli altri, storage
// ---------------------------------------------------------------------------

/**
 * Gli altri utenti: `isActive = false` e `passwordHash = NULL`. L'esportatore:
 * attivo e con la membership di `owner`. Ritorna gli utenti disattivati.
 */
export async function deactivateOtherUsers(client: pg.Client, keepUserId: string): Promise<number> {
  const others = await client.query(
    `UPDATE "User" SET "isActive" = false, "passwordHash" = NULL WHERE id <> $1`,
    [keepUserId],
  );
  await client.query(`UPDATE "User" SET "isActive" = true WHERE id = $1`, [keepUserId]);
  await client.query(`UPDATE "Membership" SET role = 'owner' WHERE "userId" = $1`, [keepUserId]);
  return others.rowCount ?? 0;
}

/**
 * Azzera le colonne personali degli ALTRI (`PERSONAL_COLUMNS`): al default
 * dello schema se ce l'hanno, altrimenti a NULL. Le righe restano.
 */
export async function clearOtherMembersPersonalData(
  client: pg.Client,
  keepUserId: string,
): Promise<{ membership: number; profile: number }> {
  const out = { membership: 0, profile: 0 };
  for (const [table, columns] of Object.entries(PERSONAL_COLUMNS) as [keyof typeof PERSONAL_COLUMNS, readonly string[]][]) {
    const { rows } = await client.query<{ column_name: string; column_default: string | null; is_nullable: string }>(
      `SELECT column_name, column_default, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND column_name = ANY($2::text[])`,
      [table, [...columns]],
    );
    const found = new Set(rows.map((r) => r.column_name));
    const absent = columns.filter((c) => !found.has(c));
    if (absent.length > 0) throw new Error(`PERSONAL_COLUMNS: ${table} non ha le colonne ${absent.join(", ")}`);
    const sets = rows.map((r) => {
      if (r.is_nullable === "YES") return `${q(r.column_name)} = NULL`;
      if (r.column_default !== null) return `${q(r.column_name)} = DEFAULT`;
      throw new Error(`PERSONAL_COLUMNS: ${table}.${r.column_name} non ha default ne' e' nullable`);
    });
    const res = await client.query(`UPDATE ${q(table)} SET ${sets.join(", ")} WHERE "userId" <> $1`, [keepUserId]);
    if (table === "Membership") out.membership = res.rowCount ?? 0;
    else out.profile = res.rowCount ?? 0;
  }
  return out;
}

/** `storageBackend = 'local'` su `Attachment` e `QuotePdf`: il desktop legge dal disco. */
export async function setLocalStorageBackend(client: pg.Client): Promise<number> {
  let n = 0;
  for (const table of ["Attachment", "QuotePdf"]) {
    n += (await client.query(`UPDATE ${q(table)} SET "storageBackend" = 'local' WHERE "storageBackend" IS DISTINCT FROM 'local'`)).rowCount ?? 0;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Segreti
// ---------------------------------------------------------------------------

export type SecretAction = "null" | "blank" | "token";

/**
 * Colonne che portano un segreto e come si neutralizzano. `null`: NULL;
 * `blank`: stringa vuota (colonna NOT NULL); `token`: `revoked-<id della riga>`
 * (colonna unica). Include anche cio' che il nome non rivela
 * (`OrganizationSettings.discordWebhookUrl`: l'URL contiene il token).
 */
export const SECRET_COLUMNS: ReadonlyArray<{ table: string; column: string; action: SecretAction }> = [
  { table: "User", column: "passwordHash", action: "null" },
  { table: "ApiToken", column: "tokenHash", action: "token" },
  { table: "Invitation", column: "tokenHash", action: "null" },
  { table: "PasswordResetToken", column: "tokenHash", action: "null" },
  { table: "PendingRegistration", column: "tokenHash", action: "null" },
  { table: "AccountErasureToken", column: "tokenHash", action: "null" },
  { table: "UserTotp", column: "secretEncrypted", action: "null" },
  { table: "TotpRecoveryCode", column: "codeHash", action: "null" },
  { table: "EmailAccount", column: "encryptedPassword", action: "blank" },
  { table: "FileShare", column: "passwordHash", action: "blank" },
  { table: "FileShare", column: "publicToken", action: "token" },
  { table: "CallProposal", column: "publicToken", action: "null" },
  { table: "OrganizationSettings", column: "discordWebhookUrl", action: "null" },
];

/** Colonne il cui nome somiglia a un segreto ma non lo e', con il perche'. */
export const NOT_SECRET_COLUMNS: Readonly<Record<string, string>> = {
  "CollabDoc.contentHash": "hash del contenuto del documento per la deduplicazione, non un segreto",
  "User.passwordChangedAt": "data dell'ultimo cambio di password, non la password",
  "FileShare.passwordUpdatedAt": "data dell'ultima modifica della password, non la password",
};

/** Il nome combacia con questo: o e' in `SECRET_COLUMNS`, o in `NOT_SECRET_COLUMNS`, o `assertSecretsClassified` fallisce. */
export const SECRET_NAME = /password|secret|token|hash|apikey|credential|encrypted/i;

export async function assertSecretsClassified(client: pg.Client): Promise<void> {
  const { rows } = await client.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name <> '_prisma_migrations' AND column_name ~* $1
      ORDER BY table_name, column_name`,
    [SECRET_NAME.source],
  );
  const known = new Set([...SECRET_COLUMNS.map((s) => `${s.table}.${s.column}`), ...Object.keys(NOT_SECRET_COLUMNS)]);
  const missing = rows.map((r) => `${r.table_name}.${r.column_name}`).filter((k) => !known.has(k));
  if (missing.length > 0) {
    throw new Error(
      `Colonne con un nome da segreto non classificate: ${missing.join(", ")}. Mettile in SECRET_COLUMNS (con l'azione) o in NOT_SECRET_COLUMNS (con il perche').`,
    );
  }
}

/**
 * Colonne JSON che fotografano righe d'azienda e possono portare una colonna
 * segreta come CHIAVE (`AuditLog.before/after` salvano le impostazioni intere,
 * webhook compreso). Si toglie la chiave ovunque compaia, a qualunque
 * profondita' e per qualunque `entityType`: le chiavi sono quelle di
 * `SECRET_COLUMNS` piu' ogni chiave il cui nome somiglia a un segreto o a un
 * webhook. Le altre colonne JSON (`Quote.*`, `QuoteVersion.*`,
 * `ExportJob.*`) non fotografano righe con
 * segreti: controllato sullo schema, vedi `docs/SECURITY.md`.
 */
export const SECRET_JSON_COLUMNS: ReadonlyArray<{ table: string; column: string }> = [
  { table: "AuditLog", column: "before" },
  { table: "AuditLog", column: "after" },
  { table: "TimelineEvent", column: "metadata" },
  { table: "Communication", column: "metadata" },
];
const SECRET_JSON_KEY = `${SECRET_NAME.source}|webhook`;

/** Toglie dai JSON la chiave di ogni colonna segreta. Ritorna le righe toccate. */
async function stripSecretKeysFromJson(client: pg.Client): Promise<number> {
  await client.query(`
    CREATE OR REPLACE FUNCTION pg_temp.strip_secret_keys(j jsonb, keys text[], re text) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE AS $f$
    BEGIN
      IF j IS NULL THEN RETURN NULL; END IF;
      IF jsonb_typeof(j) = 'object' THEN
        RETURN COALESCE((SELECT jsonb_object_agg(e.key, pg_temp.strip_secret_keys(e.value, keys, re))
                           FROM jsonb_each(j) e WHERE NOT (e.key = ANY(keys) OR e.key ~* re)), '{}'::jsonb);
      ELSIF jsonb_typeof(j) = 'array' THEN
        RETURN COALESCE((SELECT jsonb_agg(pg_temp.strip_secret_keys(v, keys, re)) FROM jsonb_array_elements(j) v), '[]'::jsonb);
      END IF;
      RETURN j;
    END $f$`);
  const keys = [...new Set(SECRET_COLUMNS.map((s) => s.column))];
  let n = 0;
  for (const { table, column } of SECRET_JSON_COLUMNS) {
    const t = q(table);
    const col = q(column);
    const res = await client.query(
      `UPDATE ${t} SET ${col} = pg_temp.strip_secret_keys(${col}, $1::text[], $2) WHERE ${col} IS NOT NULL AND ${col} IS DISTINCT FROM pg_temp.strip_secret_keys(${col}, $1::text[], $2)`,
      [keys, SECRET_JSON_KEY],
    );
    n += res.rowCount ?? 0;
  }
  return n;
}

/**
 * Neutralizza i segreti nel temporaneo e rende inattivo cio' che ne dipendeva:
 * i token API sono revocati, le caselle email non sincronizzano, i link di
 * condivisione dei file sono revocati. Ritorna le colonne trattate.
 */
export async function neutralizeSecrets(client: pg.Client): Promise<{ table: string; column: string }[]> {
  await client.query("BEGIN");
  try {
    for (const s of SECRET_COLUMNS) {
      const t = q(s.table);
      const col = q(s.column);
      if (s.action === "null") await client.query(`UPDATE ${t} SET ${col} = NULL WHERE ${col} IS NOT NULL`);
      else if (s.action === "blank") await client.query(`UPDATE ${t} SET ${col} = '' WHERE ${col} <> ''`);
      else await client.query(`UPDATE ${t} SET ${col} = 'revoked-' || "id" WHERE ${col} NOT LIKE 'revoked-%'`);
    }
    await client.query(`UPDATE "ApiToken" SET "revokedAt" = COALESCE("revokedAt", now())`);
    await client.query(`UPDATE "EmailAccount" SET "syncEnabled" = false`);
    await client.query(`UPDATE "FileShare" SET "revokedAt" = COALESCE("revokedAt", now())`);
    await stripSecretKeysFromJson(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  return SECRET_COLUMNS.map(({ table, column }) => ({ table, column }));
}

/**
 * Le regole 4-6 del piano in un colpo solo, da chiamare dopo `rewriteIds` con
 * l'id nuovo dell'esportatore: altri utenti inattivi, dati personali degli
 * altri azzerati, storage locale, segreti neutralizzati.
 */
export async function applyArchiveRules(client: pg.Client, keepUserId: string) {
  await assertSecretsClassified(client);
  const deactivated = await deactivateOtherUsers(client, keepUserId);
  const personal = await clearOtherMembersPersonalData(client, keepUserId);
  const storage = await setLocalStorageBackend(client);
  const secrets = await neutralizeSecrets(client);
  return { deactivated, personal, storage, secrets };
}
