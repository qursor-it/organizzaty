import type pg from "pg";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { TEXT_COLUMN_KINDS } from "@/modules/exports/export.rewrite";
import { NOT_USER_REFERENCE_COLUMNS, USER_REFERENCE_COLUMNS } from "@/modules/exports/export.user-refs";
import { ImportError } from "./import.types";

/**
 * Riscrittura PURA delle righe dell'archivio durante l'importazione (C3, task 7b, prima meta').
 * La copia vera (tabelle temporanee, INSERT SELECT) e' la seconda meta' e usa `rewriteRow`.
 *
 * Gli id dell'archivio si TENGONO (scelta 7), tranne: l'azienda `default-organization` -> id nuovo,
 * gli utenti via `userMap`, i token pubblici (rigenerati). Mai sostituzione di sottostringa: valore
 * intero per colonna, elemento per elemento negli array, per chiave nei JSON. Cosi' un testo libero
 * o una email che contengono `local-owner` restano intatti.
 */

export const SOURCE_ORGANIZATION_ID = "default-organization";

/** Tabelle che l'importazione non copia, col motivo. */
export const EXCLUDED_FROM_IMPORT: Record<string, string> = {
  Subscription: "abbonamento: dato di piattaforma, l'azienda nuova ha gia' il suo piano",
  Plan: "catalogo delle fasce: dato di piattaforma",
  PlatformSettings: "impostazioni di piattaforma: non appartengono a nessuna azienda",
  ApiToken: "token API: segreti dell'azienda di origine, non si portano in un'altra",
  Invitation: "inviti pendenti: portano un destinatario e un token, non hanno senso nell'azienda nuova",
  SupportAccessGrant: "consenso all'accesso del supporto: non deve mai essere riattivato da un import",
  ExportJob: "stato dei job di esportazione: operativo, non un dato dell'azienda",
  ImportJob: "stato dei job di importazione: operativo, non un dato dell'azienda",
  OrganizationDeletion: "registro delle cancellazioni: di sola piattaforma",
  PendingStorageOp: "coda delle operazioni sullo storage: stato operativo di piattaforma",
  PendingUserErasure: "cancellazioni utente in attesa: stato operativo di piattaforma",
  AccountErasureToken: "link di cancellazione dell'account: solo hash, legato a un utente",
  PasswordResetToken: "token di recupero password: monouso, non si importa",
  UserTotp: "segreto del secondo fattore: non viaggia tra aziende",
  TotpRecoveryCode: "codici di recupero del secondo fattore: non viaggiano tra aziende",
  LegalAcceptance: "accettazioni dei testi legali: dato di piattaforma legato all'utente",
  PlatformAdmin: "amministratori della piattaforma: dato di piattaforma",
  PlatformAuditLog: "registro di piattaforma: riguarda tutte le aziende",
  PendingRegistration: "registrazione in attesa di conferma: dato di piattaforma",
  CollabDoc: "stato Yjs del collab: lo ricostruisce il sidecar dall'HTML",
  RateLimitBucket: "contatori del rate limit: effimeri, senza dato dell'azienda",
  _prisma_migrations: "storia dello schema: non e' un dato dell'azienda",
  Organization: "gestita a parte: l'azienda esiste gia', non si copia",
  User: "gestita a parte: gli utenti si creano con la mappa degli utenti (import.users)",
  UserProfile: "gestita a parte: si fonde il profilo dell'owner, gli altri si creano con gli utenti",
  Membership: "gestita a parte: si aggiorna quella dell'owner reale, le altre non si copiano",
  OrganizationSettings: "gestita a parte: si aggiorna la riga esistente con i campi dell'archivio",
};

/** Colonna con chiave esterna verso `User(id)` o `Organization(id)`, letta dal catalogo del temporaneo. */
export type FkColumn = { table: string; column: string; references: "User" | "Organization" };

/** Entita' polimorfa: `idColumn` vale un id utente o dell'azienda solo per certi valori di `typeColumn`. */
export type PolymorphicPair = { typeColumn: string; idColumn: string };

export type TableRewritePlan = {
  orgColumns: string[];
  userColumns: string[];
  userArrayColumns: string[];
  /** Colonne JSON dove si riscrivono i valori sotto le chiavi `id` / `*Id` / `*Ids`. */
  jsonPaths: string[];
  polymorphic: PolymorphicPair[];
  tokenColumns: string[];
  /** Colonne con chiave dello storage: si riscrivono con `ctx.mapStorageKey` (se presente). */
  storageKeyColumns: string[];
};

export type RewritePlan = Record<string, TableRewritePlan>;

/**
 * Colonne JSON delle tabelle copiate. Il test di completezza (integrazione) le confronta con il
 * catalogo: una colonna JSON nuova non passa finche' non e' qui.
 */
export const JSON_ID_COLUMNS: readonly string[] = [
  "AuditLog.after",
  "AuditLog.before",
  "Communication.metadata",
  "Quote.sectionsConfig",
  "Quote.timelineItems",
  "QuoteVersion.assetManifest",
  "QuoteVersion.snapshot",
  "TimelineEvent.metadata",
];

const POLYMORPHIC_TABLES = ["Attachment", "AuditLog", "Comment", "Notification", "TagAssignment", "TimelineEvent"];
const TOKEN_COLUMNS: readonly string[] = ["FileShare.publicToken", "CallProposal.publicToken"];
const ID_KEY = /(^id$|Ids?$)/;

/** `entityType` che indicano un utente o l'azienda (confronto senza maiuscole). */
const USER_TYPES = new Set(["user"]);
const ORG_TYPES = new Set(["organization"]);

function split(key: string): [string, string] {
  const i = key.indexOf(".");
  return [key.slice(0, i), key.slice(i + 1)];
}

export function importedTables(): string[] {
  return [...ORGANIZATION_MODELS].filter((m) => !(m in EXCLUDED_FROM_IMPORT)).sort();
}

export function buildRewritePlan(fkColumns: FkColumn[]): RewritePlan {
  const plan: RewritePlan = {};
  for (const t of importedTables()) {
    plan[t] = {
      orgColumns: [],
      userColumns: [],
      userArrayColumns: [],
      jsonPaths: [],
      polymorphic: POLYMORPHIC_TABLES.includes(t) ? [{ typeColumn: "entityType", idColumn: "entityId" }] : [],
      tokenColumns: [],
      storageKeyColumns: [],
    };
  }
  const addUnique = (list: string[], v: string) => {
    if (!list.includes(v)) list.push(v);
  };
  for (const fk of fkColumns) {
    const p = plan[fk.table];
    if (!p) continue;
    addUnique(fk.references === "Organization" ? p.orgColumns : p.userColumns, fk.column);
  }
  for (const key of USER_REFERENCE_COLUMNS) {
    const [table, column] = split(key);
    const p = plan[table];
    if (!p) continue;
    addUnique(/Ids$/.test(column) ? p.userArrayColumns : p.userColumns, column);
  }
  for (const key of JSON_ID_COLUMNS) {
    const [table, column] = split(key);
    if (plan[table]) addUnique(plan[table].jsonPaths, column);
  }
  for (const key of TOKEN_COLUMNS) {
    const [table, column] = split(key);
    if (plan[table]) addUnique(plan[table].tokenColumns, column);
  }
  for (const [key, kind] of Object.entries(TEXT_COLUMN_KINDS)) {
    if (kind !== "storageKey") continue;
    const [table, column] = split(key);
    if (plan[table]) addUnique(plan[table].storageKeyColumns, column);
  }
  return plan;
}

/**
 * Legge dal catalogo le FK a colonna singola verso `User(id)` e `Organization(id)`.
 * Va chiamata sul database PRINCIPALE (sola lettura): il catalogo del temporaneo e' controllato dall'archivio.
 */
export async function readFkColumns(client: pg.Client): Promise<FkColumn[]> {
  const { rows } = await client.query<{ child: string; col: string; parent: string }>(
    `SELECT cl.relname AS child, a.attname AS col, pcl.relname AS parent
       FROM pg_constraint c
       JOIN pg_class cl ON cl.oid = c.conrelid
       JOIN pg_class pcl ON pcl.oid = c.confrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND n.nspname = 'public' AND array_length(c.conkey, 1) = 1
        AND pcl.relname IN ('User', 'Organization')
      ORDER BY 1, 2`,
  );
  return rows.map((r) => ({ table: r.child, column: r.col, references: r.parent as "User" | "Organization" }));
}

export type RewriteContext = {
  plan: RewritePlan;
  organizationId: string;
  userMap: Map<string, string>;
  newToken: () => string;
  warnings: string[];
  /** Chiave dell'archivio -> chiave della nuova azienda (`mapKey`). Senza, le chiavi restano com'è. */
  mapStorageKey?: (key: string) => string;
  /** Valore di `storageBackend` delle righe con file (Attachment, QuotePdf). */
  storageBackend?: string;
  /** Colonne NOT NULL ("Tabella.colonna") del database principale: un utente sconosciuto li' e' un archivio corrotto. */
  notNull?: Set<string>;
  /** Riferimenti a utenti sconosciuti azzerati, per "Tabella.colonna" (si svuota con `flushUnknownUserWarnings`). */
  unknownCounts?: Record<string, number>;
};

/** Trasforma i conteggi dei riferimenti utente azzerati in avvisi (solo numeri, mai valori). */
export function flushUnknownUserWarnings(ctx: RewriteContext): void {
  for (const [key, n] of Object.entries(ctx.unknownCounts ?? {})) {
    ctx.warnings.push(`${key}: ${n} riferimenti a utenti non presenti nell'archivio azzerati`);
  }
  ctx.unknownCounts = {};
}

const SNAPSHOT_ASSET_KEYS = ["clientLogoKey", "brandLogoKey", "issuerSignatureKey"];

/** Riscrive per percorso (stessi di `referencedKeys`) le chiavi nei JSON di QuoteVersion, a valore intero. */
function rewriteQuoteVersionKeys(out: Record<string, unknown>, map: (key: string) => string): void {
  const snap = out.snapshot;
  if (snap && typeof snap === "object" && !Array.isArray(snap)) {
    const assets = (snap as Record<string, unknown>).assets;
    if (assets && typeof assets === "object" && !Array.isArray(assets)) {
      const a = { ...(assets as Record<string, unknown>) };
      for (const name of SNAPSHOT_ASSET_KEYS) if (typeof a[name] === "string" && a[name]) a[name] = map(a[name] as string);
      out.snapshot = { ...(snap as Record<string, unknown>), assets: a };
    }
  }
  const manifest = out.assetManifest;
  if (manifest && typeof manifest === "object" && !Array.isArray(manifest)) {
    out.assetManifest = Object.fromEntries(
      Object.entries(manifest as Record<string, unknown>).map(([k, v]) => {
        if (v && typeof v === "object" && !Array.isArray(v) && typeof (v as { key?: unknown }).key === "string" && (v as { key: string }).key) {
          return [k, { ...(v as object), key: map((v as { key: string }).key) }];
        }
        return [k, v];
      }),
    );
  }
}

/** Marcatore: l'elemento di un array va tolto. */
const REMOVE = Symbol("remove");

/**
 * Un id utente che NON e' nella mappa non si tiene mai (potrebbe essere di un'altra azienda):
 * colonna annullabile -> null, elemento di array -> tolto, NOT NULL -> archivio corrotto.
 */
function mapUser(value: unknown, table: string, column: string, ctx: RewriteContext, mode: "scalar" | "array" = "scalar"): unknown {
  if (typeof value !== "string") return value;
  const mapped = ctx.userMap.get(value);
  if (mapped !== undefined) return mapped;
  const key = `${table}.${column}`;
  if (mode === "scalar" && ctx.notNull?.has(key)) {
    throw new ImportError("corrupt", `Archivio corrotto: ${key} fa riferimento a un utente che non c'e'`);
  }
  (ctx.unknownCounts ??= {})[key] = (ctx.unknownCounts[key] ?? 0) + 1;
  return mode === "array" ? REMOVE : null;
}

/** Chiavi JSON che contengono un id utente (le altre `*Id` sono puntatori ad altre righe, restano). */
const USER_KEY = /(user|assignee|author|owner|actor|by|reviewer|interviewer|member|recipient|sender)Ids?$/i;
const USER_KEY_NAMES = new Set([...USER_REFERENCE_COLUMNS].map((k) => k.slice(k.indexOf(".") + 1).toLowerCase()));

function rewriteJson(value: unknown, key: string | null, ctx: RewriteContext, path: string): unknown {
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const v of value) {
      const r = rewriteJson(v, key, ctx, path);
      // un id utente sconosciuto in un array (stringa -> null) si toglie
      if (!(typeof v === "string" && r === null)) out.push(r);
    }
    return out;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewriteJson(v, k, ctx, path)]));
  }
  if (typeof value === "string" && key !== null && ID_KEY.test(key)) {
    if (value === SOURCE_ORGANIZATION_ID) return ctx.organizationId;
    const mapped = ctx.userMap.get(value);
    if (mapped !== undefined) return mapped;
    if (USER_KEY.test(key) || USER_KEY_NAMES.has(key.toLowerCase())) {
      (ctx.unknownCounts ??= {})[path] = (ctx.unknownCounts[path] ?? 0) + 1;
      return null;
    }
  }
  return value;
}

export function rewriteRow(
  table: string,
  row: Record<string, unknown>,
  ctx: RewriteContext,
): Record<string, unknown> {
  const p = ctx.plan[table];
  if (!p) throw new Error(`rewriteRow: la tabella ${table} non e' nel piano di riscrittura`);
  const out: Record<string, unknown> = { ...row };
  for (const c of p.orgColumns) if (c in out) out[c] = ctx.organizationId;
  for (const c of p.userColumns) {
    if (out[c] != null) out[c] = mapUser(out[c], table, c, ctx);
  }
  for (const c of p.userArrayColumns) {
    const v = out[c];
    if (Array.isArray(v)) out[c] = v.map((e) => mapUser(e, table, c, ctx, "array")).filter((e) => e !== REMOVE);
  }
  for (const c of p.jsonPaths) {
    if (out[c] != null) out[c] = rewriteJson(out[c], null, ctx, `${table}.${c} (JSON)`);
  }
  for (const c of p.tokenColumns) if (out[c] != null) out[c] = ctx.newToken();
  if (ctx.mapStorageKey) {
    const map = ctx.mapStorageKey;
    for (const c of p.storageKeyColumns) if (typeof out[c] === "string" && out[c]) out[c] = map(out[c] as string);
    if (table === "QuoteVersion") rewriteQuoteVersionKeys(out, map);
    if (ctx.storageBackend !== undefined && "storageBackend" in out) out.storageBackend = ctx.storageBackend;
  }
  for (const { typeColumn, idColumn } of p.polymorphic) {
    const type = out[typeColumn];
    const id = out[idColumn];
    if (typeof type !== "string" || typeof id !== "string") continue;
    const kind = type.toLowerCase();
    if (ORG_TYPES.has(kind)) {
      if (id === SOURCE_ORGANIZATION_ID) out[idColumn] = ctx.organizationId;
    } else if (USER_TYPES.has(kind)) {
      out[idColumn] = mapUser(id, table, idColumn, ctx);
    }
  }
  return out;
}

/** Colonne `*Id` che non sono id da riscrivere: puntatori a righe importate con lo stesso id. */
export const KEPT_ID_COLUMNS: Readonly<Record<string, string>> = NOT_USER_REFERENCE_COLUMNS;
