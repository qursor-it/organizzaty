import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import { ERASURES_PREFIX } from "@/lib/storage/prefix";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * I passi di pulizia del cron sul database vero: file da togliere, persone da cancellare, prove scadute, account senza azienda.
 * Lo storage e' una finta; le righe sono tutte con un prefisso di questo test.
 */
const storage = vi.hoisted(() => ({
  deleted: [] as string[],
  put: [] as { key: string; body: string }[],
  fail: false,
}));
vi.mock("@/lib/storage", () => ({
  createStorageProvider: () => ({
    deleteMany: async (keys: string[]) => {
      if (storage.fail) throw new Error("storage guasto");
      storage.deleted.push(...keys);
      return { deleted: keys.length };
    },
    put: async (key: string, data: Buffer) => {
      if (storage.fail) throw new Error("storage guasto");
      storage.put.push({ key, body: data.toString("utf8") });
    },
  }),
}));

import {
  MAX_ATTEMPTS,
  observeAccountsWithoutOrganization,
  runLegalProofPrune,
  runPendingStorageOps,
  runPendingUserErasures,
} from "./subscription.cron.cleanup";

const P = "zinteg-cleanup-";
const now = new Date();
const users = { hard: `${P}hard`, tomb: `${P}tomb`, orphan: `${P}orphan`, machine: `${P}machine`, erased: `${P}erased`, sig: `${P}sig` };

beforeAll(async () => {
  for (const [k, id] of Object.entries(users)) {
    await platformDb.user.create({
      data: { id, name: id, email: `${id}@test.local`, isServiceAccount: k === "machine", erasedAt: k === "erased" ? now : null },
    });
  }
  await platformDb.userProfile.create({ data: { userId: users.sig, signatureStorageKey: `${P}firma.png` } });
}, 60_000);

afterEach(() => {
  storage.fail = false;
  storage.deleted.length = 0;
  storage.put.length = 0;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: P } } });
  await platformDb.pendingUserErasure.deleteMany({ where: { userId: { startsWith: P } } });
  await platformDb.note.deleteMany({ where: { authorId: { startsWith: P } } });
  await platformDb.membership.deleteMany({ where: { userId: { startsWith: P } } });
  await platformDb.legalAcceptance.deleteMany({ where: { userId: { startsWith: P } } });
  await platformDb.user.deleteMany({ where: { id: { startsWith: P } } });
  await disconnectDb();
}, 60_000);

describe("file-da-togliere", () => {
  it("esegue cancellazioni e scritture e toglie le righe", async () => {
    await platformDb.pendingStorageOp.create({ data: { op: "delete", key: `${P}a.png` } });
    await platformDb.pendingStorageOp.create({ data: { op: "put", key: `${ERASURES_PREFIX}${P}evento.json`, body: { kind: "user", id: "x" } } });
    const r = await runPendingStorageOps();
    expect(r.ok ?? true).toBe(true);
    expect(storage.deleted).toContain(`${P}a.png`);
    expect(JSON.parse(storage.put.find((p) => p.key === `${ERASURES_PREFIX}${P}evento.json`)?.body ?? "null")).toEqual({ kind: "user", id: "x" });
    expect(await platformDb.pendingStorageOp.count({ where: { key: { contains: P } } })).toBe(0);
  });

  it("rifiuta chiavi vuote o sotto platform/ e un put senza corpo, con lastError", async () => {
    await platformDb.pendingStorageOp.create({ data: { op: "delete", key: `platform/${P}x.json` } });
    await platformDb.pendingStorageOp.create({ data: { op: "put", key: `${ERASURES_PREFIX}${P}vuoto.json` } });
    await platformDb.pendingStorageOp.create({ data: { op: "put", key: `altrove/${P}y.json`, body: { a: 1 } } });
    await runPendingStorageOps();
    const rows = await platformDb.pendingStorageOp.findMany({ where: { key: { contains: P } } });
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.attempts === 1 && r.lastError)).toBe(true);
    expect(storage.deleted.filter((k) => k.includes(P))).toEqual([]);
    expect(storage.put.filter((x) => x.key.includes(P))).toEqual([]);
  });

  it("dopo 5 tentativi la riga resta con lastError e non si riprova", async () => {
    storage.fail = true;
    await platformDb.pendingStorageOp.create({ data: { op: "delete", key: `${P}guasta.png` } });
    for (let i = 0; i < MAX_ATTEMPTS; i++) await runPendingStorageOps();
    const row = await platformDb.pendingStorageOp.findUniqueOrThrow({ where: { key: `${P}guasta.png` } });
    expect(row.attempts).toBe(MAX_ATTEMPTS);
    expect(row.lastError).toContain("storage guasto");
    storage.fail = false;
    await runPendingStorageOps();
    expect(storage.deleted).not.toContain(`${P}guasta.png`);
    expect(await platformDb.pendingStorageOp.count({ where: { key: `${P}guasta.png` } })).toBe(1);
  });
});

describe("persone-da-cancellare", () => {
  // Lo storage e' guasto: l'evento resta in coda (con lo storage vivo lo scrive subito, vedi il test sotto).
  beforeEach(() => {
    storage.fail = true;
  });

  it("hard: cancella la persona, accoda la firma e toglie la riga; una modalita' sconosciuta resta in coda con un avviso", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await platformDb.pendingUserErasure.create({ data: { userId: users.hard, mode: "hard" } });
    await platformDb.pendingUserErasure.create({ data: { userId: users.sig, mode: "hard" } });
    await platformDb.pendingUserErasure.create({ data: { userId: users.tomb, mode: "weird" } });
    const r = await runPendingUserErasures(now);
    expect(r.detail).toContain("in modalita' sconosciuta");
    expect(await platformDb.user.findUnique({ where: { id: users.hard } })).toBeNull();
    expect(await platformDb.user.findUnique({ where: { id: users.sig } })).toBeNull();
    expect(await platformDb.pendingStorageOp.findUnique({ where: { key: `${P}firma.png` } })).toMatchObject({ op: "delete" });
    expect(await platformDb.pendingStorageOp.count({ where: { op: "put", key: { contains: `user-hard-${users.hard}` } } })).toBe(1);
    expect(await platformDb.pendingUserErasure.count({ where: { userId: { in: [users.hard, users.sig] } } })).toBe(0);
    expect(await platformDb.pendingUserErasure.count({ where: { userId: users.tomb } })).toBe(1);
    expect(await platformDb.user.findUnique({ where: { id: users.tomb } })).not.toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(users.tomb));
  });
});

describe("persone-da-cancellare: uscite riapplicate dopo un ripristino", () => {
  // Lo storage e' guasto: l'evento resta in coda (con lo storage vivo lo scrive subito, vedi il test sotto).
  beforeEach(() => {
    storage.fail = true;
  });

  // Le righe di PlatformAuditLog sono append-only: id nuovi a ogni corsa, cosi non si legge la riga di una corsa precedente.
  const RUN = randomUUID().slice(0, 8);
  const mk = async (name: string, orgs: { id: string; role?: "owner" | "member" }[]) => {
    const id = `${P}${RUN}-${name}`;
    await platformDb.user.create({ data: { id, name: id, email: `${id}@test.local` } });
    for (const o of orgs) await platformDb.membership.create({ data: { organizationId: o.id, userId: id, role: o.role ?? "member" } });
    return id;
  };
  let orgA = "";
  let orgB = "";
  beforeAll(async () => {
    orgA = (await createTestOrganization({ data: { name: "ZIntegTest C2 17a A" } })).id;
    orgB = (await createTestOrganization({ data: { name: "ZIntegTest C2 17a B" } })).id;
  }, 60_000);
  afterAll(async () => {
    await platformDb.note.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
    await platformDb.invitation.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
    await platformDb.membership.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
    await deleteTestOrganizations({ where: { id: { in: [orgA, orgB] } } });
  }, 60_000);

  it("un utente uscito, ripristinato con membership e dati, torna anonimizzato", async () => {
    await mk("rest-owner", [{ id: orgA, role: "owner" }]);
    const u = await mk("rest-user", [{ id: orgA }]);
    await platformDb.note.create({ data: { organizationId: orgA, authorId: u, content: "privata", isPublic: false } });
    await platformDb.invitation.create({
      data: { organizationId: orgA, email: `${P}inv@test.local`, name: "x", tokenHash: `${P}tok`, expiresAt: new Date(Date.now() + 86_400_000), invitedById: u },
    });
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone", organizationId: orgA } });
    const r = await runPendingUserErasures(now);
    expect(r.ok).not.toBe(false);
    expect(await platformDb.membership.count({ where: { userId: u } })).toBe(0);
    expect(await platformDb.note.count({ where: { authorId: u } })).toBe(0);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u } })).erasedAt).not.toBeNull();
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { tokenHash: `${P}tok` } })).status).toBe("revoked");
    expect(await platformDb.pendingUserErasure.count({ where: { userId: u } })).toBe(0);
    expect(await platformDb.pendingStorageOp.count({ where: { op: "put", key: { contains: `user-tombstone-${u}` } } })).toBe(1);
    expect(await platformDb.platformAuditLog.count({ where: { action: "account.restore_left_without_owner", entityId: u } })).toBe(0);
  });

  it("con lo storage vivo l'evento di uscita va subito nel bucket e la riga esce dalla coda", async () => {
    storage.fail = false;
    await mk("live-owner", [{ id: orgA, role: "owner" }]);
    const u = await mk("live-user", [{ id: orgA }]);
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone", organizationId: orgA } });
    await runPendingUserErasures(now);
    expect(storage.put.some((p) => p.key.includes(`user-tombstone-${u}`))).toBe(true);
    expect(await platformDb.pendingStorageOp.count({ where: { key: { contains: `user-tombstone-${u}` } } })).toBe(0);
  });

  it("l'unico owner: l'uscita si fa e il registro lo segnala", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const u = await mk("rest-sole", [{ id: orgB, role: "owner" }]);
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone", organizationId: orgB } });
    await runPendingUserErasures(now);
    expect(await platformDb.membership.count({ where: { userId: u } })).toBe(0);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u } })).erasedAt).not.toBeNull();
    const log = await platformDb.platformAuditLog.findFirstOrThrow({ where: { action: "account.restore_left_without_owner", entityId: u } });
    expect(log).toMatchObject({ actorUserId: null, actorEmail: null, organizationId: orgB });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(u));
  });

  it("l'uscita da una di due aziende accoda l'evento e lascia l'altra membership", async () => {
    const u = await mk("rest-two", [{ id: orgA }, { id: orgB }]);
    await platformDb.note.create({ data: { organizationId: orgA, authorId: u, content: "privata A", isPublic: false } });
    await platformDb.note.create({ data: { organizationId: orgB, authorId: u, content: "privata B", isPublic: false } });
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone", organizationId: orgA } });
    const r = await runPendingUserErasures(now);
    // L'uscita c'e' ma l'account non e' stato anonimizzato: conta come uscita, non come persona cancellata.
    expect(r.detail).toContain("0 persone cancellate, 1 uscite riapplicate");
    expect(await platformDb.note.count({ where: { authorId: u, organizationId: orgA } })).toBe(0);
    expect(await platformDb.note.count({ where: { authorId: u, organizationId: orgB } })).toBe(1);
    expect(await platformDb.membership.count({ where: { userId: u, organizationId: orgA } })).toBe(0);
    expect(await platformDb.membership.count({ where: { userId: u, organizationId: orgB } })).toBe(1);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u } })).erasedAt).toBeNull();
    const ops = await platformDb.pendingStorageOp.findMany({ where: { op: "put", key: { contains: `user-tombstone-${u}` } } });
    expect(ops).toHaveLength(1);
    expect(ops[0]!.body).toMatchObject({ kind: "user", mode: "tombstone", organizationId: orgA });
  });

  it("due uscite della stessa persona da due aziende sono due righe e il cron le applica entrambe", async () => {
    const u = await mk("rest-both", [{ id: orgA }, { id: orgB }]);
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone", organizationId: orgA } });
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone", organizationId: orgB } });
    await expect(platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone", organizationId: orgB } })).rejects.toThrow();
    await runPendingUserErasures(now);
    expect(await platformDb.membership.count({ where: { userId: u } })).toBe(0);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u } })).erasedAt).not.toBeNull();
    expect(await platformDb.pendingUserErasure.count({ where: { userId: u } })).toBe(0);
  });

  it("un tombstone senza organizationId non si riapplica: conta i tentativi e tiene lastError", async () => {
    const u = await mk("rest-noorg", [{ id: orgA }]);
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone" } });
    const r = await runPendingUserErasures(now);
    expect(r.ok).toBe(false);
    const row = await platformDb.pendingUserErasure.findFirstOrThrow({ where: { userId: u } });
    expect(row.attempts).toBe(1);
    expect(row.lastError).toContain("senza azienda");
    expect(await platformDb.membership.count({ where: { userId: u } })).toBe(1);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u } })).erasedAt).toBeNull();
  });

  it("una persona che non c'e' piu': l'uscita finisce senza accodare nessun evento", async () => {
    const u = `${P}${RUN}-ghost`;
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "tombstone", organizationId: orgA } });
    await runPendingUserErasures(now);
    expect(await platformDb.pendingUserErasure.count({ where: { userId: u } })).toBe(0);
    expect(await platformDb.pendingStorageOp.count({ where: { key: { contains: u } } })).toBe(0);
  });

  it("una hard con un'altra membership conta i tentativi e si ferma a 5 con lastError", async () => {
    const u = await mk("rest-hard", [{ id: orgA }]);
    await platformDb.pendingUserErasure.create({ data: { userId: u, mode: "hard" } });
    for (let i = 0; i < MAX_ATTEMPTS + 1; i++) await runPendingUserErasures(now);
    const row = await platformDb.pendingUserErasure.findFirstOrThrow({ where: { userId: u } });
    expect(row.attempts).toBe(MAX_ATTEMPTS);
    expect(row.lastError).toContain("other_membership");
  });
});

describe("prove-legali-scadute", () => {
  it("toglie solo le prove con retainUntil passato", async () => {
    const base = { userId: `${P}u`, document: "terms", version: "1", acceptedAt: now, source: "registration" };
    await platformDb.legalAcceptance.create({ data: { ...base, retainUntil: new Date(now.getTime() - 1000) } });
    await platformDb.legalAcceptance.create({ data: { ...base, retainUntil: new Date(now.getTime() + 86_400_000) } });
    await platformDb.legalAcceptance.create({ data: { ...base, retainUntil: null } });
    await runLegalProofPrune(now);
    const left = await platformDb.legalAcceptance.findMany({ where: { userId: `${P}u` } });
    expect(left).toHaveLength(2);
    expect(left.every((l) => l.retainUntil === null || l.retainUntil > now)).toBe(true);
  });
});

describe("account-senza-azienda", () => {
  it("solo osserva: esclude macchina e anonimizzati, e non cancella niente", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await observeAccountsWithoutOrganization();
    expect(r.detail).toContain("nessuno cancellato");
    const line = warn.mock.calls.map((c) => String(c[0])).join("\n");
    expect(line).toContain(users.orphan);
    expect(line).not.toContain(users.machine);
    expect(line).not.toContain(users.erased);
    expect(await platformDb.user.findUnique({ where: { id: users.orphan } })).not.toBeNull();
  });
});
