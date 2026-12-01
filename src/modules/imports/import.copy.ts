import { randomBytes } from "node:crypto";
import type pg from "pg";
import { connect, q } from "@/modules/exports/export.scratch";
import { planTables } from "@/modules/exports/export.tables";
import { BIRTH_MODELS, CHECKED_MODELS } from "./import.empty";
import { buildRewritePlan, EXCLUDED_FROM_IMPORT, flushUnknownUserWarnings, readFkColumns, rewriteRow, type RewritePlan } from "./import.rewrite";
import { applyImportSecrets, importSecretWarnings } from "./import.secrets";
import { withImportTransaction, type ImportTx } from "./import.tx";
import { ImportError } from "./import.types";
import { buildUserMap, insertImportedUsers, mergeOwnerProfile, planUsers } from "./import.users";
import { updateSettingsSchema } from "@/modules/settings/settings.schema";
import { importTimeoutMs, scratchTableCounts, snapshotExcluded, verifyImport } from "./import.verify";

/**
 * Copia delle righe di azienda dell'importazione (C3, task 7b, seconda meta'). Tutto dentro la
 * transazione di `withImportTransaction`: niente tabelle temporanee e niente COPY, si legge a lotti
 * dal temporaneo, si riscrive in JS con `rewriteRow` e si inserisce con INSERT multi-riga
 * parametrizzato, da `hub_app` col contesto dell'azienda (la RLS controlla ogni riga).
 */

/** Sotto il tetto di 65535 parametri di Postgres. */
const MAX_PARAMS = 60_000;
const MAX_ROWS_PER_BATCH = 1000;

export type CopyContext = {
  organizationId: string;
  userMap: Map<string, string>;
  /** Id della membership dell'owner nell'archivio -> id della membership dell'owner reale. */
  membershipMap: Map<string, string>;
  warnings: string[];
  newToken?: () => string;
  /** Chiave dell'archivio -> chiave della nuova azienda; senza, le chiavi dello storage restano com'è (test senza storage). */
  mapStorageKey?: (key: string) => string;
  /** Valore di `storageBackend` per le righe con file (`provider.backend`). */
  storageBackend?: string;
  /** Righe scartate per tabella (le riempie la copia, le legge la verifica). */
  dropped?: Record<string, number>;
  /** Solo per i test: chiamata dopo ogni tabella copiata (puo' lanciare, anche in modo asincrono). */
  afterTable?: (table: string, index: number, tx: ImportTx) => void | Promise<void>;
};

export type ImportManifest = { ownerId: string | null };

const newToken = () => randomBytes(24).toString("base64url");

type ColInfo = { name: string; type: string; isEnumLike: boolean };

/**
 * Colonne lette dal temporaneo come testo e reinserite con cast esplicito: enum, timestamp senza fuso
 * (un Date locale sposterebbe l'ora), numeric (niente float) e json (niente perdita di precisione).
 */
const isTextRead = (c: ColInfo) =>
  c.isEnumLike || /^timestamp.* without time zone$/.test(c.type) || /^numeric/.test(c.type) || c.type === "jsonb" || c.type === "json";

/** Colonne scrivibili del principale (le GENERATED ALWAYS sono escluse). */
async function mainColumns(client: pg.Client, table: string): Promise<ColInfo[]> {
  const { rows } = await client.query<{ name: string; type: string; enumlike: boolean | null }>(
    `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
            (t.typtype = 'e' OR et.typtype = 'e') AS enumlike
       FROM pg_attribute a
       JOIN pg_type t ON t.oid = a.atttypid
       LEFT JOIN pg_type et ON et.oid = t.typelem AND t.typcategory = 'A'
      WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
      ORDER BY a.attnum`,
    [`public.${q(table)}`],
  );
  return rows.map((r) => ({ name: r.name, type: r.type, isEnumLike: r.enumlike === true }));
}

async function scratchColumns(client: pg.Client, table: string): Promise<Set<string>> {
  const { rows } = await client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  return new Set(rows.map((r) => r.column_name));
}

async function primaryKey(client: pg.Client, table: string): Promise<string[]> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT a.attname AS name
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = to_regclass($1) AND i.indisprimary
      ORDER BY array_position(i.indkey::int2[], a.attnum)`,
    [`public.${q(table)}`],
  );
  return rows.map((r) => r.name);
}

/** FK verso se stessa e verso Membership, lette dal catalogo del database principale. */
async function selfAndMembershipFks(client: pg.Client): Promise<{ table: string; column: string; parent: string }[]> {
  const { rows } = await client.query<{ child: string; col: string; parent: string }>(
    `SELECT cl.relname AS child, a.attname AS col, pcl.relname AS parent
       FROM pg_constraint c
       JOIN pg_class cl ON cl.oid = c.conrelid
       JOIN pg_class pcl ON pcl.oid = c.confrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND n.nspname = 'public' AND array_length(c.conkey, 1) = 1
        AND (pcl.relname = 'Membership' OR c.conrelid = c.confrelid)`,
  );
  return rows.map((r) => ({ table: r.child, column: r.col, parent: r.parent }));
}

function toParam(value: unknown, isJson: boolean): unknown {
  if (value === null || value === undefined) return null;
  if (isJson) return JSON.stringify(value);
  return value; // array, Date, Buffer: come li restituisce pg
}

const selectList = (cols: ColInfo[]) =>
  cols.map((c) => (isTextRead(c) ? `${q(c.name)}::text AS ${q(c.name)}` : q(c.name))).join(", ");

/** Colonne NOT NULL del principale ("Tabella.colonna"). */
async function notNullColumns(client: pg.Client): Promise<Set<string>> {
  const { rows } = await client.query<{ k: string }>(
    `SELECT cl.relname || '.' || a.attname AS k
       FROM pg_attribute a JOIN pg_class cl ON cl.oid = a.attrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND cl.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND a.attnotnull`,
  );
  return new Set(rows.map((r) => r.k));
}

const BIG_INT = /^-?\d+$/;
/** JSON da testo; un intero oltre la precisione di JS non si puo' riscrivere senza perderlo: archivio rifiutato. */
function parseJsonLossless(text: string, table: string, column: string): unknown {
  return JSON.parse(text, (_k, v, ctx?: { source?: string }) => {
    if (typeof v === "number" && ctx?.source && BIG_INT.test(ctx.source) && !Number.isSafeInteger(v)) {
      throw new ImportError("corrupt", `${table}.${column}: intero fuori dalla precisione supportata`);
    }
    return v;
  });
}

/** Copia le tabelle dell'azienda nell'ordine di `planTables`. Ritorna le righe inserite per tabella. */
export async function copyOrganizationRows(
  tx: ImportTx,
  scratchUrl: string,
  ctx: CopyContext,
): Promise<Record<string, number>> {
  const scratch = await connect(scratchUrl);
  const counts: Record<string, number> = {};
  try {
    const plan: RewritePlan = buildRewritePlan(await readFkColumns(tx.client));
    const tables = (await planTables(scratch)).map((p) => p.table).filter((t) => !(t in EXCLUDED_FROM_IMPORT));
    const special = await selfAndMembershipFks(tx.client);
    const rctx = {
      plan,
      organizationId: ctx.organizationId,
      userMap: ctx.userMap,
      newToken: ctx.newToken ?? newToken,
      warnings: ctx.warnings,
      mapStorageKey: ctx.mapStorageKey,
      storageBackend: ctx.storageBackend,
      notNull: await notNullColumns(tx.client),
      unknownCounts: {} as Record<string, number>,
    };

    let index = 0;
    for (const table of tables) {
      const selfCols = special.filter((s) => s.table === table && s.parent === table).map((s) => s.column);
      const memberCols = special.filter((s) => s.table === table && s.parent === "Membership").map((s) => s.column);
      const inScratch = await scratchColumns(scratch, table);
      const cols = (await mainColumns(tx.client, table)).filter((c) => inScratch.has(c.name));
      if (!cols.length) throw new Error(`Tabella ${table}: nessuna colonna in comune con l'archivio`);
      // La PK si legge dal principale: il temporaneo e' costruito dalle nostre migration ma non ci si fida.
      const pk = await primaryKey(tx.client, table);
      const keyset = pk.length === 1 && pk[0] === "id";
      if (selfCols.length && !keyset) throw new Error(`Tabella ${table}: FK verso se stessa senza PK singola "id"`);
      const order = (pk.length ? pk : cols.map((c) => c.name)).map(q).join(", ");
      const select = selectList(cols);
      const batch = Math.max(1, Math.min(MAX_ROWS_PER_BATCH, Math.floor(MAX_PARAMS / cols.length)));
      const jsonCols = new Set(cols.filter((c) => c.type === "jsonb" || c.type === "json").map((c) => c.name));
      const hasOrg = cols.some((c) => c.name === "organizationId");
      let total = 0;
      let dropped = 0;
      let secretRows = 0;
      let last: unknown = null;
      let offset = 0;

      for (;;) {
        const read = keyset
          ? await scratch.query(
              `SELECT ${select} FROM public.${q(table)} ${last === null ? "" : `WHERE "id" > $2`} ORDER BY ${order} LIMIT $1`,
              last === null ? [batch] : [batch, last],
            )
          : await scratch.query(`SELECT ${select} FROM public.${q(table)} ORDER BY ${order} LIMIT $1 OFFSET $2`, [batch, offset]);
        if (!read.rows.length) break;
        offset += read.rows.length;
        if (keyset) last = read.rows[read.rows.length - 1].id;

        const out: Record<string, unknown>[] = [];
        for (const raw of read.rows as Record<string, unknown>[]) {
          for (const c of jsonCols) if (typeof raw[c] === "string") raw[c] = parseJsonLossless(raw[c] as string, table, c);
          // Le righe che puntano a una membership non-owner si scartano: quelle membership non si importano.
          let drop = false;
          for (const c of memberCols) {
            const v = raw[c];
            if (v == null) continue;
            const mapped = ctx.membershipMap.get(String(v));
            if (mapped === undefined) drop = true;
            else raw[c] = mapped;
          }
          if (drop) {
            dropped++;
            continue;
          }
          const row = rewriteRow(table, raw, rctx);
          if (applyImportSecrets(table, row)) secretRows++;
          if (hasOrg) row.organizationId = ctx.organizationId;
          // FK verso se stessa: prima NULL, poi si sistemano (le FK del principale non sono differibili).
          for (const c of selfCols) if (c in row) row[c] = null;
          out.push(row);
        }
        if (out.length) {
          const params: unknown[] = [];
          const tuples = out.map((row) => {
            const ph = cols.map((c) => {
              params.push(toParam(row[c.name], jsonCols.has(c.name)));
              return `$${params.length}::${c.type}`;
            });
            return `(${ph.join(", ")})`;
          });
          await tx.client.query(
            `INSERT INTO public.${q(table)} (${cols.map((c) => q(c.name)).join(", ")}) VALUES ${tuples.join(", ")}`,
            params,
          );
          total += out.length;
        }
      }

      if (selfCols.length && keyset) {
        for (const col of selfCols) {
          if (!inScratch.has(col)) continue;
          let after: unknown = null;
          for (;;) {
            const r = await scratch.query<{ id: string; ref: string }>(
              `SELECT "id", ${q(col)} AS ref FROM public.${q(table)} WHERE ${q(col)} IS NOT NULL ${after === null ? "" : `AND "id" > $2`} ORDER BY "id" LIMIT $1`,
              after === null ? [MAX_ROWS_PER_BATCH] : [MAX_ROWS_PER_BATCH, after],
            );
            if (!r.rows.length) break;
            after = r.rows[r.rows.length - 1].id;
            await tx.client.query(
              `UPDATE public.${q(table)} t SET ${q(col)} = v.ref FROM (SELECT unnest($1::text[]) AS id, unnest($2::text[]) AS ref) v WHERE t."id" = v.id`,
              [r.rows.map((x) => x.id), r.rows.map((x) => x.ref)],
            );
          }
        }
      }

      flushUnknownUserWarnings(rctx);
      if (dropped) ctx.warnings.push(`${table}: ${dropped} righe scartate perche' puntano a una membership non importata`);
      if (ctx.dropped) ctx.dropped[table] = dropped;
      if (secretRows) for (const w of importSecretWarnings(table)) ctx.warnings.push(`${table}: ${secretRows} righe, ${w}`);
      counts[table] = total;
      await ctx.afterTable?.(table, index++, tx);
    }
  } finally {
    await scratch.end().catch(() => undefined);
  }
  return counts;
}

/**
 * Colonne di `OrganizationSettings` che NON si portano dall'archivio: la chiave, i segreti
 * dell'ambiente di origine (webhook Discord privato) e la data di creazione. Le colonne
 * dell'archivio che la destinazione non ha piu' (es. quelle dell'agente AI rimosso) si saltano da sole. Il resto (brand, numerazione preventivi, fatture, identita' fiscale) si porta.
 */
const SETTINGS_SKIP = new Set([
  "organizationId", "discordWebhookUrl", "createdAt",
  // Interruttore dell'MCP: si decide nel cloud, non si eredita dall'archivio (M2).
  "mcpEnabled",
]);

/** Valida un campo fuso con lo schema delle impostazioni del servizio; i campi fuori schema hanno un controllo proprio. */
function settingValid(column: string, value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (column === "timezone") {
    try {
      new Intl.DateTimeFormat("en", { timeZone: String(value) });
      return true;
    } catch {
      return false;
    }
  }
  if (column === "locale") {
    try {
      return Intl.getCanonicalLocales(String(value)).length === 1;
    } catch {
      return false;
    }
  }
  const field = (updateSettingsSchema.shape as Record<string, { safeParse(v: unknown): { success: boolean } } | undefined>)[column];
  return field ? field.safeParse(value).success : true;
}

/** Identita' fiscale, contatori e puntatori ai conti della `Membership` dell'owner (id, userId, organizationId, role restano). */
const MEMBERSHIP_MERGE = [
  "vatNumber", "taxCode", "taxRegime", "contributoPrevidenzialeRate", "personalTaxRate", "companyTaxRate",
  "personalMainAccountId", "personalTaxAccountId", "companyMainAccountId", "companyTaxAccountId",
  "invoicePrefix", "invoiceCurrentYear", "invoiceNextSequence", "defaultMoneyAccountId",
  "email", "phone", "website", "pec", "sdi", "addressLine1", "addressLine2", "city", "postalCode", "province",
  "country", "iban", "bankName", "logoUrl",
] as const;

/** Puntatori ai conti della Membership dell'owner; true = conto personale (deve essere dell'owner). */
const ACCOUNT_POINTERS: readonly (readonly [string, boolean])[] = [
  ["personalMainAccountId", true], ["personalTaxAccountId", true],
  ["companyMainAccountId", false], ["companyTaxAccountId", false], ["defaultMoneyAccountId", false],
];

/** UPDATE della riga di nascita con i valori della riga omologa dell'archivio. */
async function mergeBirthRow(
  tx: ImportTx,
  scratch: pg.Client,
  table: string,
  opts: { only?: readonly string[]; skip?: Set<string>; scratchWhere: string; scratchParams: unknown[]; targetWhere: string; targetParams: unknown[]; transform?: (column: string, value: unknown) => unknown; accept?: (column: string, value: unknown) => boolean },
): Promise<void> {
  const have = await scratchColumns(scratch, table);
  const all = (await mainColumns(tx.client, table)).filter(
    (c) => have.has(c.name) && !opts.skip?.has(c.name) && (!opts.only || opts.only.includes(c.name)),
  );
  if (!all.length) return;
  const row = (
    await scratch.query(`SELECT ${selectList(all)} FROM public.${q(table)} WHERE ${opts.scratchWhere} LIMIT 1`, opts.scratchParams)
  ).rows[0];
  if (!row) return;
  // un valore non valido non si porta: resta quello della riga nuova
  const cols = all.filter((c) => !opts.accept || opts.accept(c.name, row[c.name]));
  if (!cols.length) return;
  const params = [...opts.targetParams];
  const sets = cols.map((c) => {
    const value = opts.transform ? opts.transform(c.name, row[c.name]) : row[c.name];
    params.push(toParam(value, c.type === "jsonb" || c.type === "json"));
    return `${q(c.name)} = $${params.length}::${c.type}`;
  });
  await tx.client.query(`UPDATE public.${q(table)} SET ${sets.join(", ")} WHERE ${opts.targetWhere}`, params);
}

/** Rilegge l'emptiness in transazione con SQL esplicito: la fase di piattaforma non ha RLS, si filtra per azienda. */
async function assertEmptyInTx(tx: ImportTx, organizationId: string): Promise<void> {
  for (const model of CHECKED_MODELS) {
    const r = await tx.client.query(`SELECT 1 FROM public.${q(model)} WHERE "organizationId" = $1 LIMIT 1`, [organizationId]);
    if (r.rowCount) throw new ImportError("organization-not-empty", `L'azienda non e' vuota (${model})`);
  }
  for (const [model, allowed] of Object.entries(BIRTH_MODELS)) {
    if (allowed === "any") continue;
    const r = await tx.client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.${q(model)} WHERE "organizationId" = $1`,
      [organizationId],
    );
    if (Number(r.rows[0].n) > allowed) throw new ImportError("organization-not-empty", `L'azienda non e' vuota (${model})`);
  }
}

export type ImportResult = { counts: Record<string, number>; warnings: string[] };

/** Importazione completa in UNA transazione: utenti, righe di nascita fuse, righe d'azienda. */
export async function importIntoOrganization(opts: {
  organizationId: string;
  /** Il job: se c'e', il segno del commit (`committedAt`) si scrive nella stessa transazione. */
  jobId?: string;
  realUserId: string;
  scratchUrl: string;
  manifest: ImportManifest;
  /** Solo per i test. */
  afterTable?: CopyContext["afterTable"];
  /** Chiavi dello storage dell'archivio -> nuova azienda e backend da scrivere nelle righe (dopo l'upload dei file). */
  mapStorageKey?: CopyContext["mapStorageKey"];
  storageBackend?: CopyContext["storageBackend"];
}): Promise<ImportResult> {
  const { organizationId, realUserId, scratchUrl, manifest } = opts;
  const userPlan = await planUsers(scratchUrl, manifest);
  const mapKeyOpt = opts.mapStorageKey;
  if (mapKeyOpt && userPlan.ownerProfile?.signatureStorageKey) {
    userPlan.ownerProfile = { ...userPlan.ownerProfile, signatureStorageKey: mapKeyOpt(userPlan.ownerProfile.signatureStorageKey) };
  }
  const userMap = buildUserMap(userPlan, realUserId);
  const warnings: string[] = [];
  const dropped: Record<string, number> = {};
  const scratchCounts = await scratchTableCounts(scratchUrl);
  const totalRows = Object.values(scratchCounts).reduce((a, b) => a + b, 0);

  const counts = await withImportTransaction(organizationId, async (tx) => {
    // 1) fase di piattaforma
    tx.platformWrite();
    await assertEmptyInTx(tx, organizationId);
    await insertImportedUsers(tx.client, userPlan.others, userMap);
    await mergeOwnerProfile(tx.client, realUserId, userPlan.ownerProfile);
    const real = (
      await tx.client.query<{ id: string }>(`SELECT id FROM public."Membership" WHERE "organizationId" = $1 AND "userId" = $2`, [
        organizationId,
        realUserId,
      ])
    ).rows[0];
    if (!real) throw new Error("Membership dell'owner reale non trovata");

    // 2) da qui in poi hub_app con il contesto dell'azienda
    await tx.asApp();
    const excludedBefore = await snapshotExcluded(tx, organizationId);
    // Registro attivita' e notifiche nascono con l'azienda (anche quelle dell'importazione stessa): restano e si sommano alle copiate.
    const preexisting: Record<string, number> = {};
    for (const table of ["AuditLog", "Notification"]) {
      if (table in scratchCounts) {
        preexisting[table] = Number((await tx.client.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.${q(table)} WHERE "organizationId" = $1`, [organizationId])).rows[0].n);
      }
    }
    const membershipMap = new Map<string, string>();
    const scratch = await connect(scratchUrl);
    try {
      const archiveOwner = (
        await scratch.query<{ id: string }>(`SELECT id FROM public."Membership" WHERE "userId" = $1 LIMIT 1`, [userPlan.ownerArchiveId])
      ).rows[0];
      if (archiveOwner) membershipMap.set(archiveOwner.id, real.id);

      // 3) righe di nascita: si aggiornano, non si inseriscono
      await mergeBirthRow(tx, scratch, "OrganizationSettings", {
        skip: SETTINGS_SKIP, scratchWhere: "TRUE", scratchParams: [], targetWhere: `"organizationId" = $1`, targetParams: [organizationId],
        accept: (c, v) => {
          if (settingValid(c, v)) return true;
          warnings.push(`OrganizationSettings.${c}: valore dell'archivio non valido, tenuto quello della nuova azienda`);
          return false;
        },
        // updatedById passa dalla mappa utenti (sconosciuto -> NULL, mai un id altrui): dice chi ha davvero
        // modificato per ultimo, quindi non si forza sull'owner.
        transform: (c, v) => {
          if (c === "updatedById") {
            if (typeof v !== "string") return null;
            const mapped = userMap.get(v);
            if (mapped === undefined) warnings.push("OrganizationSettings.updatedById: utente non presente nell'archivio, azzerato");
            return mapped ?? null;
          }
          return mapKeyOpt && c === "brandLogoStorageKey" && typeof v === "string" && v ? mapKeyOpt(v) : v;
        },
      });
      if (archiveOwner) {
        await mergeBirthRow(tx, scratch, "Membership", {
          only: MEMBERSHIP_MERGE, scratchWhere: "id = $1", scratchParams: [archiveOwner.id], targetWhere: "id = $1", targetParams: [real.id],
        });
      }
    } finally {
      await scratch.end().catch(() => undefined);
    }

    // 4) righe d'azienda
    const copied = await copyOrganizationRows(tx, scratchUrl, {
      organizationId, userMap, membershipMap, warnings, dropped, afterTable: opts.afterTable,
      mapStorageKey: opts.mapStorageKey, storageBackend: opts.storageBackend,
    });

    // 4b) puntatori ai conti dell'owner: solo conti della nuova azienda (e dell'owner, se personali), altrimenti NULL
    for (const [col, personal] of ACCOUNT_POINTERS) {
      const r = await tx.client.query(
        `UPDATE public."Membership" m SET ${q(col)} = NULL
          WHERE m.id = $1 AND m.${q(col)} IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public."MoneyAccount" a
             WHERE a.id = m.${q(col)} AND a."organizationId" = $2 ${personal ? 'AND a."ownerUserId" = $3' : ""})`,
        personal ? [real.id, organizationId, realUserId] : [real.id, organizationId],
      );
      if (r.rowCount) warnings.push(`Membership.${col}: puntava a un conto non valido per la nuova azienda, azzerato`);
    }

    // 5) verifica: ultimo passo prima del COMMIT, uno scarto annulla tutto
    await verifyImport(tx, { organizationId, realUserId, scratchUrl, counts: copied, scratchCounts, dropped, excludedBefore, preexisting });
    // 6) segno del commit: nella stessa transazione, cosi' esiste se e solo se la copia e' stata confermata
    if (opts.jobId) {
      const marked = await tx.client.query(`UPDATE public."ImportJob" SET "committedAt" = now() WHERE id = $1 AND "organizationId" = $2`, [opts.jobId, organizationId]);
      if (marked.rowCount !== 1) throw new Error("Job dell'importazione non trovato nella transazione");
    }
    return copied;
  }, { statementTimeoutMs: importTimeoutMs(totalRows) });
  return { counts, warnings };
}
