import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// recent-auth importa la sessione di NextAuth, che fuori da Next non si carica: la conferma qui e' iniettata.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/modules/subscriptions/subscription.entitlements", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/subscriptions/subscription.entitlements")>();
  return { ...real, getEntitlements: vi.fn(real.getEntitlements) };
});
vi.mock("./org-deletion.notify", () => ({
  notifyDeletionRequested: vi.fn(async () => undefined),
  notifyDeletionCancelled: vi.fn(async () => undefined),
  notifyDeletionStarted: vi.fn(async () => undefined),
  notifyDeletionFinished: vi.fn(async () => undefined),
}));

import { auth } from "@/auth";
import { UnauthorizedError } from "@/lib/errors";
import { findActiveMember } from "@/lib/auth/member";
import { requireUser } from "@/lib/auth";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { leaveOrganization } from "@/modules/member-exit/member-exit.service";
import type { AuthUser } from "@/lib/access-control/core";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { ERASURES_PREFIX } from "@/lib/storage/prefix";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createTestOrganization } from "@/tests/integration/organizations";
import { runOrganizationDeletion } from "./org-deletion.engine";
import { deletionOrder } from "./org-deletion.order";
import * as notify from "./org-deletion.notify";
import { scratchName } from "@/modules/exports/export.scratch";
import { cancelOrganizationDeletion, requestOrganizationDeletion } from "./org-deletion.service";

/**
 * Prova di isolamento a tre aziende (A, B, C create dal test, mai `default-organization`): si cancella A
 * fino a `done` e B e C devono restare identiche, riga per riga. La fixture riempie OGNI tabella d'azienda
 * leggendo l'ordine dal catalogo (`deletionOrder`): un generatore legge colonne obbligatorie e chiavi
 * esterne da `information_schema`/`pg_catalog` e inserisce padri prima, riusando le righe gia' create.
 */
const tag = `ziso${Date.now().toString(36)}`;
const PAST = new Date(Date.now() - 24 * 3600 * 1000);

/** Schema vero di `hub-verify-pg`, letto e scritto col proprietario (`DATABASE_URL`): la fixture non passa dalla guardia. */
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
let root = "";
let storage: LocalFileStorageProvider;
let originalRunEnabled = false;
let settingsExisted = false;
let allTables: string[] = [];
let order: Awaited<ReturnType<typeof deletionOrder>>;

type Org = { id: string; owner: { id: string; email: string }; unprefixed: string; prefixed: string };
const orgs: Org[] = [];
const userIds: string[] = [];
const unfilled = new Map<string, string>();
let counter = 0;
const scratchNames: string[] = [];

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
  await db.query(`DELETE FROM "LegalAcceptance" WHERE "userId" = ANY($1)`, [userIds]);
  await db.query(`DELETE FROM "UserProfile" WHERE "userId" = ANY($1)`, [userIds]);
  await db.query(`DELETE FROM "User" WHERE id = ANY($1)`, [userIds]);
}


const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;
const savedEnv: Record<string, string | undefined> = {};
const confirm = { confirm: vi.fn(async () => undefined) };
const asOwner = <T>(o: Org, fn: () => Promise<T>) => withOrganization(o.id, fn);
const actorOf = (o: Org) => ({ id: o.owner.id, role: "owner", isActive: true, via: "ui" }) as AuthUser;

/** Fotografia con `updatedAt` escluso e senza AuditLog (richiesta e annullo ne scrivono di proposito) e, per SupportAccessGrant, senza la sola colonna revokedAt (la richiesta revoca i consensi del supporto, per scelta e non si ripristinano). */
async function looseSnapshot(orgId: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const t of allTables.filter((x) => x !== "AuditLog")) {
    const strip = t === "SupportAccessGrant" ? " - 'revokedAt'" : "";
    const { rows } = await db.query<{ r: string }>(
      `SELECT (to_jsonb(x) - 'updatedAt'${strip})::text AS r FROM "${t}" x WHERE "organizationId" = $1 ORDER BY 1`,
      [orgId],
    );
    out[t] = rows.map((x) => x.r);
  }
  const org = await db.query<{ r: string }>(`SELECT (to_jsonb(x) - 'updatedAt')::text AS r FROM "Organization" x WHERE id = $1`, [orgId]);
  out["Organization"] = org.rows.map((x) => x.r);
  return out;
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL mancante: il test legge il catalogo vero");
  await db.connect();
  order = await deletionOrder(db);
  allTables = [...order.tables, ...order.finalTables];
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: "2525", SMTP_SECURE: "false", SMTP_USER: "u", SMTP_PASSWORD: "p", MAIL_FROM: "noreply@qursor.it", APP_URL: "https://app.example.it" });
  const settingsRow = await platformDb.platformSettings.findUnique({ where: { id: "platform" } });
  settingsExisted = settingsRow !== null;
  originalRunEnabled = settingsRow?.deletionRunEnabled ?? false;
  await setRunEnabled(true);
  root = await mkdtemp(path.join(tmpdir(), "org-flow-"));
  storage = new LocalFileStorageProvider(root);
});

afterAll(async () => {
  try {
    await db.query(`DELETE FROM "PlatformAuditLog" WHERE "organizationId" = ANY($1)`, [orgs.map((o) => o.id)]).catch(() => undefined);
    await cleanup();
    for (const n of scratchNames) await db.query(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`).catch(() => undefined);
  } finally {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    if (settingsExisted) await setRunEnabled(originalRunEnabled);
    else await db.query(`DELETE FROM "PlatformSettings" WHERE id = 'platform'`).catch(() => undefined);
    await db.end();
    await rm(root, { recursive: true, force: true });
  }
});

describe("flusso di cancellazione a tre aziende", () => {
  it("richiesta, scadenza, motore: A sparisce, B e C identiche; ripensamento e interruttore spento", { timeout: 280_000 }, async () => {
    for (const label of ["a", "b", "c", "d"]) {
      const id = `${tag}-${label}`;
      await createTestOrganization({ data: { id, name: id } });
      await platformDb.subscription.update({ where: { organizationId: id }, data: { status: "active" } });
      const owner = await makeUser(`owner${label}`);
      orgs.push({ id, owner, unprefixed: `legacy/${tag}/${id}/allegato.bin`, prefixed: `org/${id}/f.txt` });
      await platformDb.membership.create({ data: { organizationId: id, userId: owner.id, role: "owner" } });
      await platformDb.userProfile.create({ data: { userId: owner.id } });
    }
    const [a, b, c, d] = orgs as [Org, Org, Org, Org];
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
    expect(Object.keys(missing), JSON.stringify(missing, null, 1)).toEqual([]);
    // Un database temporaneo per un'esportazione di A e uno per una di B (nome vero: hub_export_<idJob>).
    const scratchOf = async (o: Org) => scratchName((await db.query<{ id: string }>(`SELECT id FROM "ExportJob" WHERE "organizationId" = $1 LIMIT 1`, [o.id])).rows[0]!.id);
    const scratchA = await scratchOf(a);
    const scratchB = await scratchOf(b);
    scratchNames.push(scratchA, scratchB);
    // Creati dal ruolo di esportazione (come fa l'app): e' il proprietario, e puo' toglierli il motore.
    const exporter = new pg.Client({ connectionString: process.env.DATABASE_URL_EXPORT ?? process.env.DATABASE_URL });
    await exporter.connect();
    for (const n of [scratchA, scratchB]) await exporter.query(`CREATE DATABASE "${n}"`);
    await exporter.end();
    const scratchExists = async (n: string) => ((await db.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [n])).rowCount ?? 0) > 0;
    expect(await scratchExists(scratchA)).toBe(true);
    // Una riga di login (token di recupero) per l'owner di A: deve sparire con lui.
    await platformDb.passwordResetToken.create({ data: { userId: a.owner.id, tokenHash: `${tag}-reset`, expiresAt: new Date(Date.now() + 3600_000) } });
    const proofIds: string[] = [];
    for (const u of [a.owner, tomb, shared]) {
      const p = await platformDb.legalAcceptance.create({ data: { userId: u.id, document: "terms", version: "v1", acceptedAt: new Date(), source: "registration" } });
      proofIds.push(p.id);
    }
    const before = new Map<string, Snapshot>();
    for (const o of orgs) before.set(o.id, await snapshotOf(o.id));
    const usersBefore = new Map<string, string | null>();
    for (const id of [a.owner.id, b.owner.id, c.owner.id, shared.id]) usersBefore.set(id, await userRowText(id));

    // (g) ripensamento: D richiesta e annullata, tutte le tabelle come prima.
    const dBefore = await looseSnapshot(d.id);
    await asOwner(d, () => requestOrganizationDeletion(actorOf(d), { confirmName: d.id }, confirm));
    expect((await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: d.id } })).status).toBe("deleting");
    expect((await db.query(`SELECT count(*)::int AS n FROM "SupportAccessGrant" WHERE "organizationId" = $1 AND "revokedAt" IS NOT NULL`, [d.id])).rows[0].n, "(g) consensi revocati dalla richiesta").toBeGreaterThan(0);
    await asOwner(d, () => cancelOrganizationDeletion(actorOf(d), confirm));
    expect((await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: d.id } })).state, "(g) stato dopo l'annullo").toBe("cancelled");
    expect(await looseSnapshot(d.id), "(g) D come prima").toEqual(dBefore);

    // A: richiesta vera dal servizio, poi scadenza forzata.
    await asOwner(a, () => requestOrganizationDeletion(actorOf(a), { confirmName: a.id }, confirm));
    await platformDb.organizationDeletion.update({ where: { organizationId: a.id }, data: { scheduledFor: PAST } });

    // (h) interruttore spento: la scadenza non cancella niente e nessun avviso parte.
    const afterRequest = await snapshotOf(a.id);
    await setRunEnabled(false);
    const off = await runOrganizationDeletion(a.id, { storage });
    expect(off.outcome).toBe("skipped");
    for (const fn of [notify.notifyDeletionRequested, notify.notifyDeletionStarted, notify.notifyDeletionFinished]) {
      if (fn === notify.notifyDeletionRequested) continue;
      expect(fn).not.toHaveBeenCalled();
    }
    expect((await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: a.id } })).state).toBe("scheduled");
    expect(await snapshotOf(a.id)).toEqual(afterRequest);
    expect((await storage.get(a.prefixed)).toString()).toBe("x");
    expect((await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: a.id } })).deletionWarnedAt).toBeNull();
    await setRunEnabled(true);

    let outcome = "continued";
    for (let i = 0; i < 30 && outcome === "continued"; i++) outcome = (await runOrganizationDeletion(a.id, { storage })).outcome;
    expect(outcome).toBe("done");

    // (a)
    const afterA = await snapshotOf(a.id);
    for (const t of allTables) expect(afterA[t]!.count, `${t} di A`).toBe(0);
    expect((await db.query(`SELECT 1 FROM "Organization" WHERE id = $1`, [a.id])).rowCount).toBe(0);
    expect(await keysUnder(`org/${a.id}/`)).toEqual([]);
    await expect(storage.get(a.unprefixed)).rejects.toThrow();
    expect(await userRowText(a.owner.id), "(a) owner di A").toBeNull();
    expect(await db.query(`SELECT 1 FROM "PasswordResetToken" WHERE "tokenHash" = $1`, [`${tag}-reset`]).then((r) => r.rowCount), "(a) token di login di A").toBe(0);
    expect(await userRowText(tomb.id), "(a) tombstone di A").toBeNull();
    expect((await db.query(`SELECT 1 FROM "User" WHERE "erasedFromOrganizationId" = $1`, [a.id])).rowCount).toBe(0);
    expect((await db.query(`SELECT 1 FROM "CollabDoc" WHERE "organizationId" = $1`, [a.id])).rowCount).toBe(0);
    expect(await scratchExists(scratchA)).toBe(false);
    expect(await scratchExists(scratchB)).toBe(true);

    // (b)
    for (const o of [b, c]) {
      expect(await snapshotOf(o.id)).toEqual(before.get(o.id));
      expect((await storage.get(o.prefixed)).toString()).toBe("x");
      expect((await storage.get(`org/${o.id}/sub/g.txt`)).toString()).toBe("y");
      expect((await storage.get(o.unprefixed)).toString()).toBe("z");
      expect(await userRowText(o.owner.id)).toBe(usersBefore.get(o.owner.id));
    }
    expect(await userRowText(shared.id)).toBe(usersBefore.get(shared.id));
    expect(await platformDb.membership.count({ where: { userId: shared.id } })).toBe(1);

    // (d) le prove di chi e' stato cancellato restano, staccate; quella di chi resta (shared) no. Nessuna FK.
    const proofs = await platformDb.legalAcceptance.findMany({ where: { id: { in: proofIds } } });
    expect(proofs).toHaveLength(3);
    for (const p of proofs) {
      if (p.userId === shared.id) {
        expect(p.detachedAt).toBeNull();
        continue;
      }
      expect(p.detachedAt).not.toBeNull();
      expect((p.emailHmac ?? "").length).toBeGreaterThan(10);
      expect(p.retainUntil).not.toBeNull();
    }
    expect((await db.query(`SELECT 1 FROM pg_constraint WHERE contype = 'f' AND conrelid = 'public."LegalAcceptance"'::regclass`)).rowCount).toBe(0);

    // (e) una sessione di A: nessun membro, UnauthorizedError e non un 500, getEntitlements mai chiamato.
    // Utente vivo (shared resta in B) con una sessione che dice A: azienda sparita.
    expect(await userRowText(shared.id)).not.toBeNull();
    expect(await findActiveMember(platformDb, shared.id, a.id), "(e)").toBeNull();
    vi.mocked(auth).mockResolvedValue({ user: { id: shared.id, organizationId: a.id } } as never);
    vi.mocked(getEntitlements).mockClear();
    await expect(requireUser()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(getEntitlements).not.toHaveBeenCalled();

    // (c)
    const rec = await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: a.id } });
    expect(rec.state).toBe("done");
    expect(rec.completedAt).not.toBeNull();
    const rowsDone = Object.values((rec.progress as { rows?: Record<string, number> }).rows ?? {}).reduce((x, y) => x + y, 0);
    const progressRows = (rec.progress as { rows?: Record<string, number> }).rows ?? {};
    for (const t of order.tables) expect(progressRows[t] ?? 0, `(c) conteggio di ${t}`).toBe(before.get(a.id)![t]!.count + (t === "AuditLog" ? 1 : 0)); // la richiesta scrive una voce nel registro del cliente
    expect(rowsDone, "(c) somma dei conteggi").toBeGreaterThan(0);
    const audits = await platformDb.platformAuditLog.findMany({ where: { organizationId: a.id, action: "organization.deleted" } });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorEmail).toBeNull();
    const text = JSON.stringify(audits[0]);
    for (const secret of [a.owner.email, shared.email, "ownera", "shared", "tomb"]) expect(text, `(c) ${secret} nel registro`).not.toContain(secret);
    for (const r of await platformDb.platformAuditLog.findMany({ where: { organizationId: a.id, action: "organization.deletion_requested" } })) {
      expect(r.actorEmail).toBeNull();
    }
    // L'evento del registro e' in coda o gia' nello storage (l'invio e' best effort).
    const queued = await platformDb.pendingStorageOp.findMany({ where: { key: { contains: a.id } } });
    const stored = (await keysUnder(ERASURES_PREFIX)).filter((k) => k.includes(a.id));
    // Con lo storage del test il flush dopo il commit riesce: l'evento e' nello storage e la coda e' vuota.
    expect(queued, "(c) coda vuota").toHaveLength(0);
    expect(stored.filter((k) => k.includes("-organization-")), "(c) evento nel registro").toHaveLength(1);
  });
});

describe("seconda parte: uscita durante la cancellazione e link pubblici", () => {
  it("(i) e (j) su un'azienda in deleting", { timeout: 200_000 }, async () => {
    const id = `${tag}-e`;
    await createTestOrganization({ data: { id, name: id } });
    await platformDb.subscription.update({ where: { organizationId: id }, data: { status: "active" } });
    const owner = await makeUser("ownere");
    const m1 = await makeUser("m1");
    const m2 = await makeUser("m2");
    const e: Org = { id, owner, unprefixed: `legacy/${tag}/${id}/a.bin`, prefixed: `org/${id}/f.txt` };
    orgs.push(e);
    await platformDb.membership.create({ data: { organizationId: id, userId: owner.id, role: "owner" } });
    for (const u of [m1, m2]) await platformDb.membership.create({ data: { organizationId: id, userId: u.id } });
    await fillOrganization(e);
    const share = await platformDb.fileShare.findFirstOrThrow({ where: { organizationId: id } });
    const callToken = `${tag}-call-token`;
    await db.query(`UPDATE "CallProposal" SET "publicToken" = $1, "deletedAt" = NULL WHERE "organizationId" = $2`, [callToken, id]);
    const hit = async (kind: "fileShare" | "callProposal", token: string) =>
      withPublicTokenOrganization(kind, token, async () => "trovato", () => "non trovato");
    expect(await hit("fileShare", share.publicToken)).toBe("trovato");
    expect(await hit("callProposal", callToken)).toBe("trovato");

    await asOwner(e, () => requestOrganizationDeletion(actorOf(e), { confirmName: id }, confirm));
    expect(await hit("fileShare", share.publicToken)).toBe("non trovato");
    expect(await hit("callProposal", callToken)).toBe("non trovato");

    const leave = (u: { id: string; email: string }) =>
      asOwner(e, () =>
        leaveOrganization(
          { id: u.id, role: "member", isActive: true, via: "ui" } as AuthUser,
          { confirmEmail: u.email, exportConfirmed: false, skipExport: true },
          { confirm: async () => undefined, sendMail: () => undefined },
        ),
      );
    // Prima di startedAt l'uscita riesce.
    await leave(m1);
    expect(await platformDb.membership.count({ where: { organizationId: id, userId: m1.id } })).toBe(0);
    // Il motore parte davvero (scadenza passata) e si ferma dopo la fase dei file: startedAt lo scrive lui.
    await platformDb.organizationDeletion.update({ where: { organizationId: id }, data: { scheduledFor: PAST } });
    const first = await runOrganizationDeletion(id, { storage, testHooks: { stopAfterPhase: "files" } });
    expect(first.outcome, "(i) primo giro").toBe("continued");
    expect((await platformDb.organizationDeletion.findUniqueOrThrow({ where: { organizationId: id } })).startedAt).not.toBeNull();
    const userBefore = await userRowText(m2.id);
    const membershipsBefore = await platformDb.membership.count({ where: { organizationId: id } });
    await expect(leave(m2)).rejects.toThrow(/in corso/);
    expect(await platformDb.membership.count({ where: { organizationId: id } })).toBe(membershipsBefore);
    expect(await userRowText(m2.id)).toBe(userBefore);
    // Il motore finisce: E sparisce e con lei tutti, compreso il tombstone di chi era uscito.
    let outcome = "continued";
    for (let i = 0; i < 30 && outcome === "continued"; i++) outcome = (await runOrganizationDeletion(id, { storage })).outcome;
    expect(outcome, "(i) fine").toBe("done");
    const afterE = await snapshotOf(id);
    for (const t of allTables) expect(afterE[t]!.count, `(i) ${t} di E`).toBe(0);
    for (const u of [m1, m2, owner]) expect(await userRowText(u.id), `(i) utente ${u.id}`).toBeNull();
    expect((await db.query(`SELECT 1 FROM "User" WHERE "erasedFromOrganizationId" = $1`, [id])).rowCount, "(i) tombstone di E").toBe(0);
    expect(await platformDb.pendingUserErasure.count({ where: { userId: { in: [m1.id, m2.id] } } }), "(i) coda persone").toBe(0);
  });
});
