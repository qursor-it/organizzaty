import type { Client } from "pg";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { RLS_EXEMPT_MODELS, RLS_MEMBERSHIP_MODELS } from "@/lib/db/rls-models";

export type TableKind = "organization" | "global" | "excluded";
export type TableClass = { kind: TableKind; reason?: string };

/**
 * Registro esplicito di OGNI tabella di `public` per l'esportazione.
 * - `organization`: ha `organizationId`, si copia filtrando per azienda;
 * - `global`: Organization, User, UserProfile, con filtro esplicito sugli id;
 * - `excluded`: non va nell'archivio, con il motivo obbligatorio.
 * Un modello nuovo senza voce qui fa lanciare `planTables`: chi lo aggiunge
 * sceglie `organization` oppure scrive perche' lo esclude.
 */
const EXCLUDED: Record<string, string> = {
  _prisma_migrations: "si copia intera da `hub_export`: e' la storia dello schema, non un dato dell'azienda",
  CollabDoc:
    "stato Yjs del sidecar collab: non viaggia nell'archivio: le colonne HTML sono gia' riscritte e il collab lo ricostruisce dall'HTML se la riga manca",
  ExportJob:
    "stato del job di esportazione: ha `organizationId` ma non ha senso in un archivio spostato in un'altra installazione, e l'archivio non deve contenere se stesso",
  ImportJob:
    "stato del job di importazione: non va nell'archivio",
  Invitation:
    "inviti pendenti (B4): portano il destinatario e un token, non hanno senso in un archivio spostato in un'altra installazione",
  SupportAccessGrant:
    "consenso all'accesso del supporto (B5b): ha `organizationId` ma non deve mai viaggiare in un archivio, e un import futuro non deve poterlo riattivare; l'altra installazione non lo eredita. Il dump dello schema gira come hub_export, quindi non si toglie nessun privilegio",
  PasswordResetToken:
    "token monouso di recupero (B4): non e' un dato dell'azienda e non si porta fuori",
  Plan: "catalogo delle fasce di piattaforma (B3): il desktop non ha piani, e le fasce non sono un dato dell'azienda",
  Subscription:
    "abbonamento dell'azienda (B3): ha `organizationId` ma e' un dato di piattaforma; il desktop non ha piani e la sua migration crea gia' la riga dell'azienda locale con i limiti a -1",
  RateLimitBucket:
    "contatori del rate limit (B3): tabella UNLOGGED senza modello Prisma, effimera (si svuota dopo un crash) e senza organizationId; non e' un dato dell'azienda",
  PlatformAdmin: "amministratori della piattaforma (B5): non e' un dato dell'azienda e non si porta fuori",
  UserTotp: "segreto del secondo fattore (B5): cifrato, ma non deve mai viaggiare in un archivio",
  TotpRecoveryCode: "codici di recupero del secondo fattore (B5): solo hash, ma non devono mai viaggiare in un archivio",
  PlatformAuditLog: "registro di piattaforma (B5): riguarda tutte le aziende, non e' un dato di una sola e il desktop non lo usa",
  PendingRegistration:
    "registrazione in attesa di conferma (C1): email, nome e hash del token di un estraneo che non ha ancora un account; non e' un dato dell'azienda e non si porta fuori",
  LegalAcceptance:
    "accettazioni dei testi legali (C1): legate a User e non a un'azienda, dato di piattaforma; il desktop non ha registrazione",
  OrganizationDeletion:
    "registro delle cancellazioni di azienda (C2): di sola piattaforma, senza FK verso Organization perche' sopravvive all'azienda; il desktop non lo usa",
  AccountErasureToken:
    "link di cancellazione dell'account (C2): solo hash del token, legato a User; non deve mai viaggiare in un archivio",
  PendingStorageOp: "coda delle operazioni sullo storage dopo un commit (C2): stato operativo di piattaforma, non un dato dell'azienda",
  PendingUserErasure: "persone da cancellare dopo un ripristino (C2): stato operativo di piattaforma, non un dato dell'azienda",
  PlatformSettings: "impostazioni di piattaforma (B3, una riga): non appartengono a nessuna azienda e il desktop non le usa",
};

/** Esenti da RLS (o con la policy per membership di User) e copiate come globali: tutte tranne quelle escluse (le tabelle di piattaforma di B3). */
export const GLOBAL_TABLES = [...Object.keys(RLS_EXEMPT_MODELS), ...Object.keys(RLS_MEMBERSHIP_MODELS)].filter((m) => !(m in EXCLUDED));

export const TABLE_CLASSES: Record<string, TableClass> = {
  ...Object.fromEntries(
    [...ORGANIZATION_MODELS].filter((m) => !(m in EXCLUDED)).map((m) => [m, { kind: "organization" } as TableClass]),
  ),
  ...Object.fromEntries(GLOBAL_TABLES.map((m) => [m, { kind: "global" } as TableClass])),
  ...Object.fromEntries(Object.entries(EXCLUDED).map(([m, reason]) => [m, { kind: "excluded", reason } as TableClass])),
};

export type TablePlan = { table: string; kind: "organization" | "global" };

export class UnclassifiedTableError extends Error {
  constructor(
    readonly table: string,
    detail: string,
  ) {
    super(`Tabella ${table}: ${detail}`);
    this.name = "UnclassifiedTableError";
  }
}

/** Nomi delle tabelle ordinarie dello schema `public`. */
export async function publicTables(client: Client): Promise<string[]> {
  const { rows } = await client.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  return rows.map((r) => r.tablename);
}

/** Chiavi esterne dello schema `public`: figlio -> padre (una riga per vincolo). */
export async function foreignKeys(client: Client): Promise<{ child: string; parent: string }[]> {
  const { rows } = await client.query<{ child: string; parent: string }>(
    `SELECT cl.relname AS child, pl.relname AS parent
       FROM pg_constraint c
       JOIN pg_class cl ON cl.oid = c.conrelid
       JOIN pg_class pl ON pl.oid = c.confrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE c.contype = 'f' AND n.nspname = 'public'`,
  );
  return rows;
}

/**
 * Le tabelle da copiare (`organization` e `global`) in ordine topologico per
 * le chiavi esterne: il padre prima del figlio. Una FK auto-referenziale non
 * pesa sull'ordine tra tabelle (la copia la gestisce con vincoli differiti,
 * vedi export.scratch.ts). Lancia `UnclassifiedTableError` se il catalogo e il
 * registro non coincidono; un ciclo tra tabelle diverse lancia un errore che
 * le nomina.
 */
export async function planTables(client: Client): Promise<TablePlan[]> {
  const tables = await publicTables(client);
  for (const t of tables) {
    if (!(t in TABLE_CLASSES)) {
      throw new UnclassifiedTableError(t, "non e' in TABLE_CLASSES: scegli `organization` o scrivi il motivo dell'esclusione");
    }
  }
  for (const t of Object.keys(TABLE_CLASSES)) {
    if (!tables.includes(t)) throw new UnclassifiedTableError(t, "e' in TABLE_CLASSES ma non esiste piu' in `public`");
  }

  const { rows: withOrg } = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'organizationId'`,
  );
  const hasOrg = new Set(withOrg.map((r) => r.table_name));
  for (const t of tables) {
    const { kind } = TABLE_CLASSES[t];
    if (kind === "organization" && !hasOrg.has(t)) {
      throw new UnclassifiedTableError(t, "e' `organization` ma non ha la colonna organizationId");
    }
    if (kind === "global" && hasOrg.has(t)) throw new UnclassifiedTableError(t, "e' `global` ma ha organizationId");
  }

  const plan = tables
    .filter((t) => TABLE_CLASSES[t].kind !== "excluded")
    .map((t) => ({ table: t, kind: TABLE_CLASSES[t].kind as "organization" | "global" }));
  const inPlan = new Set(plan.map((p) => p.table));

  const parents = new Map<string, Set<string>>(plan.map((p) => [p.table, new Set<string>()]));
  for (const { child, parent } of await foreignKeys(client)) {
    if (!inPlan.has(child) || child === parent) continue;
    if (!inPlan.has(parent)) {
      throw new UnclassifiedTableError(child, `ha una chiave esterna verso ${parent}, che non va nell'archivio`);
    }
    parents.get(child)!.add(parent);
  }

  // Kahn, con scelta alfabetica per un ordine stabile.
  const ordered: TablePlan[] = [];
  const done = new Set<string>();
  let remaining = [...plan].sort((a, b) => a.table.localeCompare(b.table));
  while (remaining.length > 0) {
    const ready = remaining.filter((p) => [...parents.get(p.table)!].every((x) => done.has(x)));
    if (ready.length === 0) {
      throw new Error(`Ciclo di chiavi esterne tra le tabelle: ${remaining.map((p) => p.table).join(", ")}`);
    }
    for (const p of ready) {
      ordered.push(p);
      done.add(p.table);
    }
    remaining = remaining.filter((p) => !done.has(p.table));
  }
  return ordered;
}
