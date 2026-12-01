import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformDb } from "@/lib/db";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createTestOrganization } from "@/tests/integration/organizations";
import { runOrganizationDeletion } from "./org-deletion.engine";
import { deletionOrder } from "./org-deletion.order";

/**
 * Prova di isolamento a tre aziende (A, B, C create dal test, mai `default-organization`): si cancella A
 * fino a `done` e B e C devono restare identiche, riga per riga. La fixture riempie OGNI tabella d'azienda
 * leggendo l'ordine dal catalogo (`deletionOrder`): un generatore legge colonne obbligatorie e chiavi
 * esterne da `information_schema`/`pg_catalog` e inserisce padri prima, riusando le righe gia' create.
 */
const tag = `ziso${Date.now().toString(36)}`;
const PAST = new Date(Date.now() - 24 * 3600 * 1000);
/** Tabelle d'azienda che il generatore non sa riempire (con il motivo). Vuota: le riempie tutte. */
const KNOWN_UNFILLED: Record<string, string> = {};

/** Schema vero di `hub-verify-pg`, letto e scritto col proprietario (`DATABASE_URL`): la fixture non passa dalla guardia. */
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
let root = "";
let storage: LocalFileStorageProvider;
let originalRunEnabled = false;
let allTables: string[] = [];
let order: Awaited<ReturnType<typeof deletionOrder>>;

type Org = { id: string; owner: { id: string; email: string }; unprefixed: string; prefixed: string };
const orgs: Org[] = [];
const userIds: string[] = [];
const unfilled = new Map<string, string>();
let counter = 0;

async function setRunEnabled(value: boolean) {
  await platformDb.platformSettings.upsert({
    where: { id: "platform" },
    create: { id: "platform", deletionRunEnabled: value },
    update: { deletionRunEnabled: value },
  });
}

async function makeUser(name: string) {
  const user = await platformDb.user.create({ data: { name, email: `${tag}-${name}@test.local`.toLowerCase() } });
  userIds.push(user.id);
  return user;
}

type Col = { name: string; required: boolean; category: string; typname: string; type: string; maxLen: number | null; labels: string[] | null };

async function columnsOf(table: string): Promise<Col[]> {
  const { rows } = await db.query<{
    name: string;
    notnull: boolean;
    hasdef: boolean;
    category: string;
    typname: string;
    type: string;
    atttypmod: number;
    labels: string[] | null;
  }>(
    `SELECT a.attname AS name, a.attnotnull AS notnull, a.atthasdef AS hasdef, t.typcategory AS category, t.typname,
            format_type(a.atttypid, a.atttypmod) AS type, a.atttypmod,
            (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = a.atttypid) AS labels
       FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
      WHERE a.attrelid = format('public.%I', $1::text)::regclass AND a.attnum > 0 AND NOT a.attisdropped
        AND a.attgenerated = '' AND a.attidentity = ''
      ORDER BY a.attnum`,
    [table],
  );
  return rows.map((r) => ({
    name: r.name,
    required: r.notnull && !r.hasdef,
    category: r.category,
    typname: r.typname,
    type: r.type,
    maxLen: r.type.startsWith("character varying(") ? Number.parseInt(r.type.slice(18), 10) : null,
    labels: r.labels,
  }));
}

/** Le chiavi esterne della tabella, anche composte: colonne figlie, tabella padre, colonne padre. */
async function fksOf(table: string) {
  const { rows } = await db.query<{ child: string[]; parent: string; pcols: string[] }>(
    `SELECT (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS child,
            pl.relname AS parent,
            (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(c.confkey) WITH ORDINALITY k(attnum, ord)
              JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS pcols
       FROM pg_constraint c JOIN pg_class pl ON pl.oid = c.confrelid
      WHERE c.contype = 'f' AND c.conrelid = format('public.%I', $1::text)::regclass`,
    [table],
  );
  return rows;
}

function valueFor(table: string, col: Col, org: Org): string {
  counter += 1;
  const unique = `${tag}-${table}-${col.name}-${counter}`.toLowerCase();
  if (col.labels) return col.labels[0]!;
  if (col.category === "A") return "{}";
  if (col.category === "B") return "false";
  if (col.category === "N") return "1";
  if (col.category === "D") return new Date().toISOString();
  if (col.typname === "jsonb" || col.typname === "json") return "{}";
  if (col.typname === "uuid") return randomUUID();
  if (col.typname === "bytea") return "\\x00";
  if (col.category === "S") {
    if (table === "Attachment" && col.name === "storageKey") return org.unprefixed;
    return col.maxLen ? unique.slice(-col.maxLen) : unique;
  }
  throw new Error(`Tipo non gestito ${col.type} (${table}.${col.name})`);
}

/** Una riga per `org` in `table`: colonne obbligatorie dal catalogo, chiavi esterne dalle righe gia' presenti. */
async function fillTable(table: string, org: Org): Promise<void> {
  const existing = await db.query(`SELECT 1 FROM "${table}" WHERE "organizationId" = $1 LIMIT 1`, [org.id]);
  if (existing.rowCount) return;
  const cols = await columnsOf(table);
  const values = new Map<string, string>();
  values.set("organizationId", org.id);
  // Un'esportazione pronta, non in corso (lo stato ha un default, ma "queued" farebbe rimandare il motore).
  if (table === "ExportJob") {
    values.set("status", "ready");
    values.set("archiveKey", `org/${org.id}/exports/pronta.zip`);
  }
  for (const fk of await fksOf(table)) {
    if (fk.parent === table || fk.child.every((c) => values.has(c))) continue;
    const required = fk.child.some((c) => cols.find((x) => x.name === c)?.required);
    if (!required) continue;
    const parentHasOrg = (await columnsOf(fk.parent)).some((c) => c.name === "organizationId");
    const select = fk.pcols.map((c) => `"${c}"::text AS "${c}"`).join(", ");
    let row: Record<string, string> | undefined;
    if (fk.parent === "User") row = { id: org.owner.id };
    else if (fk.parent === "Organization") row = { id: org.id };
    else if (parentHasOrg) row = (await db.query(`SELECT ${select} FROM "${fk.parent}" WHERE "organizationId" = $1 LIMIT 1`, [org.id])).rows[0];
    else row = (await db.query(`SELECT ${select} FROM "${fk.parent}" LIMIT 1`)).rows[0];
    if (!row) throw new Error(`nessuna riga padre in ${fk.parent}`);
    fk.child.forEach((c, i) => values.set(c, row![fk.pcols[i]!]!));
  }
  for (const col of cols) {
    if (!col.required || values.has(col.name)) continue;
    values.set(col.name, valueFor(table, col, org));
  }
  const names = [...values.keys()];
  const casts = names.map((n, i) => `$${i + 1}::${cols.find((c) => c.name === n)!.type}`);
  await db.query(`INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(", ")}) VALUES (${casts.join(", ")})`, names.map((n) => values.get(n)!));
}

async function fillOrganization(org: Org) {
  // Le finali (Membership, ecc.) non hanno chiavi esterne verso l'ordine: prima, poi i padri dell'ordine.
  const sequence = [...order.finalTables, ...[...order.tables].reverse()];
  for (const table of sequence) {
    // Il savepoint non serve: ogni INSERT e' un'istruzione a se' (autocommit).
    try {
      await fillTable(table, org);
    } catch (error) {
      unfilled.set(table, error instanceof Error ? error.message : String(error));
    }
  }
}

type Snapshot = Record<string, { count: number; hash: string }>;

async function snapshotOf(orgId: string): Promise<Snapshot> {
  const out: Snapshot = {};
  for (const t of allTables) {
    const { rows } = await db.query<{ c: number; h: string }>(
      `SELECT count(*)::int AS c, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${t}" x WHERE "organizationId" = $1`,
      [orgId],
    );
    out[t] = { count: rows[0]!.c, hash: rows[0]!.h };
  }
  return out;
}

async function userRowText(id: string): Promise<string | null> {
  const { rows } = await db.query<{ t: string }>(`SELECT x::text AS t FROM "User" x WHERE id = $1`, [id]);
  return rows[0]?.t ?? null;
}

async function keysUnder(prefix: string): Promise<string[]> {
  const out: string[] = [];
  for await (const k of storage.listKeys(prefix)) out.push(k);
  return out;
}

async function cleanup() {
  const ids = orgs.map((o) => o.id);
  if (ids.length === 0) return;
  for (const t of [...order.tables, "Membership", "UserModuleAccess", "OrganizationSettings"]) {
    await db.query(`DELETE FROM "${t}" WHERE "organizationId" = ANY($1)`, [ids]).catch(() => undefined);
  }
  await db.query(`DELETE FROM "OrganizationDeletion" WHERE "organizationId" = ANY($1)`, [ids]);
  await db.query(`DELETE FROM "Subscription" WHERE "organizationId" = ANY($1)`, [ids]);
  await db.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [ids]);
  await db.query(`DELETE FROM "PendingStorageOp" WHERE key LIKE $1`, [`%${tag}%`]);
  for (const o of orgs) await db.query(`DELETE FROM "PendingStorageOp" WHERE key LIKE $1`, [`%${o.id}%`]);
  await db.query(`DELETE FROM "UserProfile" WHERE "userId" = ANY($1)`, [userIds]);
  await db.query(`DELETE FROM "User" WHERE id = ANY($1)`, [userIds]);
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL mancante: il test legge il catalogo vero");
  await db.connect();
  order = await deletionOrder(db);
  allTables = [...order.tables, ...order.finalTables];
  originalRunEnabled = (await platformDb.platformSettings.findUnique({ where: { id: "platform" } }))?.deletionRunEnabled ?? false;
  await setRunEnabled(true);
  root = await mkdtemp(path.join(tmpdir(), "org-iso-"));
  storage = new LocalFileStorageProvider(root);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await setRunEnabled(originalRunEnabled);
    await db.end();
    await rm(root, { recursive: true, force: true });
  }
});

describe("isolamento della cancellazione a tre aziende", () => {
  it("cancella A fino a done e lascia B e C identiche, con ruoli veri e senza", { timeout: 240_000 }, async () => {
    for (const label of ["a", "b", "c"]) {
      const id = `${tag}-${label}`;
      await createTestOrganization({ data: { id, name: id } });
      const owner = await makeUser(`owner${label}`);
      orgs.push({ id, owner, unprefixed: `legacy/${tag}/${id}/allegato.bin`, prefixed: `org/${id}/f.txt` });
      await platformDb.membership.create({ data: { organizationId: id, userId: owner.id, role: "owner" } });
      await platformDb.userProfile.create({ data: { userId: owner.id } });
    }
    const [a, b, c] = orgs as [Org, Org, Org];
    // Un utente membro di A e di B, un ex membro anonimizzato di A.
    const shared = await makeUser("shared");
    await platformDb.membership.create({ data: { organizationId: a.id, userId: shared.id } });
    await platformDb.membership.create({ data: { organizationId: b.id, userId: shared.id } });
    await platformDb.userProfile.create({ data: { userId: shared.id } });
    const tomb = await makeUser("tomb");
    await platformDb.user.update({ where: { id: tomb.id }, data: { erasedAt: new Date(), erasedFromOrganizationId: a.id, deletedAt: new Date() } });

    for (const o of orgs) {
      await storage.put(o.prefixed, Buffer.from("x"));
      await storage.put(`org/${o.id}/sub/g.txt`, Buffer.from("y"));
      await storage.put(o.unprefixed, Buffer.from("z"));
      await fillOrganization(o);
    }
    const missing = Object.fromEntries(unfilled);
    // Le tabelle non riempite devono essere solo quelle note; il report le elenca.
    expect(Object.keys(missing).sort(), JSON.stringify(missing, null, 1)).toEqual(Object.keys(KNOWN_UNFILLED).sort());

    // Ogni tabella dell'ordine e ogni finale ha almeno una riga per azienda (tranne le note).
    const before = new Map<string, Snapshot>();
    for (const o of orgs) {
      before.set(o.id, await snapshotOf(o.id));
      for (const t of allTables) {
        if (t in KNOWN_UNFILLED) continue;
        expect(before.get(o.id)![t]!.count, `${t} di ${o.id}`).toBeGreaterThan(0);
      }
    }
    const usersBefore = new Map<string, string | null>();
    for (const id of [a.owner.id, b.owner.id, c.owner.id, shared.id]) usersBefore.set(id, await userRowText(id));

    await db.query(`UPDATE "Subscription" SET status = 'deleting' WHERE "organizationId" = $1`, [a.id]);
    await platformDb.organizationDeletion.create({
      data: { organizationId: a.id, origin: "platform", requestedAt: PAST, scheduledFor: PAST, previousStatus: "active", state: "scheduled" },
    });
    let outcome = "continued";
    for (let i = 0; i < 30 && outcome === "continued"; i++) {
      outcome = (await runOrganizationDeletion(a.id, { storage })).outcome;
    }
    expect(outcome).toBe("done");

    // A: niente in nessuna tabella, nessun file, nessun utente solo suo, nessun tombstone.
    const afterA = await snapshotOf(a.id);
    for (const t of allTables) expect(afterA[t]!.count, `${t} di A`).toBe(0);
    expect((await db.query(`SELECT 1 FROM "Organization" WHERE id = $1`, [a.id])).rowCount).toBe(0);
    expect(await keysUnder(`org/${a.id}/`)).toEqual([]);
    await expect(storage.get(a.unprefixed)).rejects.toThrow();
    expect(await userRowText(a.owner.id)).toBeNull();
    expect(await userRowText(tomb.id)).toBeNull();
    expect((await db.query(`SELECT 1 FROM "User" WHERE "erasedFromOrganizationId" = $1`, [a.id])).rowCount).toBe(0);

    // B e C: stessi conteggi e stesso contenuto riga per riga, file presenti, utenti intatti.
    for (const o of [b, c]) {
      expect(await snapshotOf(o.id)).toEqual(before.get(o.id));
      expect((await storage.get(o.prefixed)).toString()).toBe("x");
      expect((await storage.get(`org/${o.id}/sub/g.txt`)).toString()).toBe("y");
      expect((await storage.get(o.unprefixed)).toString()).toBe("z");
      expect(await userRowText(o.owner.id)).toBe(usersBefore.get(o.owner.id));
    }
    // L'utente di A e B resta, col profilo e con la sola membership di B.
    expect(await userRowText(shared.id)).toBe(usersBefore.get(shared.id));
    expect(await platformDb.userProfile.findUnique({ where: { userId: shared.id } })).not.toBeNull();
    expect(await platformDb.membership.count({ where: { userId: shared.id } })).toBe(1);
    expect(await platformDb.membership.count({ where: { userId: shared.id, organizationId: b.id } })).toBe(1);
  });
});
