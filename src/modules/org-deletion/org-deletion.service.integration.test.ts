import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// recent-auth importa la sessione di NextAuth, che fuori da Next non si carica: la conferma qui e' iniettata.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { hashPassword } from "@/lib/auth/password";
import { platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/access-control/core";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { withOrganization } from "@/lib/organization-context";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { deletionOrder } from "./org-deletion.order";
import {
  cancelOrganizationDeletion,
  cancelOrganizationDeletionByPlatform,
  requestOrganizationDeletion,
  startOrganizationDeletionByPlatform,
} from "./org-deletion.service";

/** Aziende create dal test. Mai `default-organization`. */
const tag = `zsvc${Date.now().toString(36)}`;
const created: string[] = [];
const userIds: string[] = [];
const DAY = 24 * 3600 * 1000;
const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;
const savedEnv: Record<string, string | undefined> = {};
let originalSettings: { deletionGraceDays: number; deletionRunEnabled: boolean } = { deletionGraceDays: 30, deletionRunEnabled: false };

const okConfirm = vi.fn(async () => undefined);
const hooks = { confirm: okConfirm };

async function setSettings(data: { deletionGraceDays?: number; deletionRunEnabled?: boolean }) {
  await platformDb.platformSettings.upsert({ where: { id: "platform" }, create: { id: "platform", ...data }, update: data });
}

async function makeOrg(name: string, status: "trial" | "active" | "suspended" = "active", password?: string) {
  const id = `${tag}-${name}`;
  created.push(id);
  await createTestOrganization({ data: { id, name: `Azienda ${id}` } });
  await platformDb.subscription.update({ where: { organizationId: id }, data: { status } });
  const user = await platformDb.user.create({ data: { name: "Owner", email: `${id}@test.local`, ...(password ? { passwordHash: await hashPassword(password) } : {}) } });
  userIds.push(user.id);
  return { id, name: `Azienda ${id}`, actor: { id: user.id, role: "owner", isActive: true, via: "ui" } as AuthUser };
}

/** Tutte le tabelle d'azienda (elenco di `deletionOrder`) piu' `Organization`, righe in JSON senza `updatedAt`. */
let tables: string[] = [];
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
async function snapshot(organizationId: string) {
  const out: Record<string, string[]> = {};
  // AuditLog cresce di proposito (richiesta e annullo): lo si asserisce a parte.
  for (const t of tables.filter((x) => x !== "AuditLog")) {
    const { rows } = await db.query<{ r: string }>(
      `SELECT (to_jsonb(t) - 'updatedAt')::text AS r FROM "${t}" t WHERE "organizationId" = $1 ORDER BY 1`,
      [organizationId],
    );
    out[t] = rows.map((x) => x.r);
  }
  const org = await db.query<{ r: string }>(`SELECT (to_jsonb(t) - 'updatedAt')::text AS r FROM "Organization" t WHERE id = $1`, [organizationId]);
  out["Organization"] = org.rows.map((x) => x.r);
  return out;
}

const admin = { id: "admin-test", email: "admin@test.local", name: "Admin" } as unknown as PlatformAdminActor;
const sub = (id: string) => platformDb.subscription.findUniqueOrThrow({ where: { organizationId: id } });
const del = (id: string) => platformDb.organizationDeletion.findUnique({ where: { organizationId: id } });
const asOwner = <T>(o: { id: string }, fn: () => Promise<T>) => withOrganization(o.id, fn);

beforeAll(async () => {
  await db.connect();
  const order = await deletionOrder(db);
  tables = [...order.tables, ...order.finalTables];
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  const s = await platformDb.platformSettings.findUnique({ where: { id: "platform" } });
  originalSettings = { deletionGraceDays: s?.deletionGraceDays ?? 30, deletionRunEnabled: s?.deletionRunEnabled ?? false };
});

beforeEach(async () => {
  okConfirm.mockClear();
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "2525",
    SMTP_SECURE: "false",
    SMTP_USER: "u",
    SMTP_PASSWORD: "p",
    MAIL_FROM: "noreply@qursor.it",
    APP_URL: "https://app.example.it",
  });
  await setSettings({ deletionGraceDays: 30, deletionRunEnabled: true });
});

afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: { in: created } } });
  await platformDb.supportAccessGrant.deleteMany({ where: { organizationId: { in: created } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: created } } });
  await platformDb.platformAuditLog.deleteMany({ where: { organizationId: { in: created } } }).catch(() => undefined);
  await deleteTestOrganizations({ where: { id: { in: created } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await setSettings(originalSettings);
  await db.end();
});

describe("requestOrganizationDeletion", () => {
  it("porta l'azienda a deleting con scheduledFor a +30 giorni, azzera gli avvisi e revoca i consensi del supporto", async () => {
    const o = await makeOrg("req");
    await platformDb.subscription.update({ where: { organizationId: o.id }, data: { lastDeletionWarningDays: 3, deletionWarnedAt: new Date() } });
    const grant = await platformDb.supportAccessGrant.create({ data: { organizationId: o.id, grantedById: o.actor.id, expiresAt: new Date(Date.now() + DAY) } });
    const now = new Date("2026-10-21T10:00:00Z");
    const r = await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name, password: "x" }, { ...hooks, now }));
    expect(r.scheduledFor.getTime()).toBe(now.getTime() + 30 * DAY);
    const s = await sub(o.id);
    expect(s.status).toBe("deleting");
    expect(s.lastDeletionWarningDays).toBeNull();
    expect(s.deletionWarnedAt).toBeNull();
    const d = await del(o.id);
    expect(d).toMatchObject({ origin: "owner", state: "scheduled", previousStatus: "active", requestedById: o.actor.id, startedAt: null });
    expect((await platformDb.supportAccessGrant.findUniqueOrThrow({ where: { id: grant.id } })).revokedAt).not.toBeNull();
    expect(okConfirm).toHaveBeenCalledTimes(1);
  });

  it("con deletionGraceDays 45 e' +45, e cambiarlo dopo non sposta la richiesta", async () => {
    await setSettings({ deletionGraceDays: 45 });
    const o = await makeOrg("grace");
    const now = new Date("2026-10-21T10:00:00Z");
    const r = await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, { ...hooks, now }));
    expect(r.scheduledFor.getTime()).toBe(now.getTime() + 45 * DAY);
    await setSettings({ deletionGraceDays: 7 });
    expect((await del(o.id))!.scheduledFor.getTime()).toBe(now.getTime() + 45 * DAY);
  });

  it("scrive il registro del cliente e quello di piattaforma con attore null (actorEmail NULL)", async () => {
    const o = await makeOrg("audit");
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks));
    const mine = await platformDb.auditLog.findMany({ where: { organizationId: o.id, action: "organization.deletion_requested" } });
    expect(mine).toHaveLength(1);
    expect(mine[0]!.userId).toBe(o.actor.id);
    expect(JSON.stringify(mine[0]!.after)).not.toContain(o.name);
    const plat = await platformDb.platformAuditLog.findMany({ where: { organizationId: o.id, action: "organization.deletion_requested" } });
    expect(plat).toHaveLength(1);
    expect(plat[0]!.actorEmail).toBeNull();
    expect(plat[0]!.actorUserId).toBeNull();
  });

  it("l'aggancio delle email riceve la richiesta", async () => {
    const o = await makeOrg("hook");
    const onRequested = vi.fn(async () => undefined);
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, { ...hooks, onRequested }));
    expect(onRequested).toHaveBeenCalledWith(expect.objectContaining({ organizationId: o.id, origin: "owner" }));
  });

  it("richiesta doppia: la seconda e' rifiutata e non crea una seconda riga", async () => {
    const o = await makeOrg("double");
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks));
    await expect(asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks))).rejects.toThrow("gia' in cancellazione");
    expect(await platformDb.organizationDeletion.count({ where: { organizationId: o.id } })).toBe(1);
  });

  it("due richieste insieme: una passa, l'altra e' rifiutata, una sola riga", async () => {
    const o = await makeOrg("race");
    const results = await Promise.allSettled([
      asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks)),
      asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks)),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((x) => x.status === "rejected")).toHaveLength(1);
    expect(await platformDb.organizationDeletion.count({ where: { organizationId: o.id } })).toBe(1);
    expect(await platformDb.platformAuditLog.count({ where: { organizationId: o.id, action: "organization.deletion_requested" } })).toBe(1);
  });

  it("con la conferma vera: password sbagliata rifiutata senza scrivere, password giusta passa", async () => {
    const o = await makeOrg("realconfirm", "active", "segreta-123");
    await expectRefusedUntouched(o, o.actor, { confirmName: o.name, password: "sbagliata" } as never, {});
    await expectRefusedUntouched(o, o.actor, { confirmName: o.name } as never, {});
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name, password: "segreta-123" }));
    expect((await sub(o.id)).status).toBe("deleting");
  });

  async function expectRefusedUntouched(o: Awaited<ReturnType<typeof makeOrg>>, actor: AuthUser, input: { confirmName: unknown; password?: unknown }, h: Parameters<typeof requestOrganizationDeletion>[2] = hooks) {
    const before = await sub(o.id);
    await expect(asOwner(o, () => requestOrganizationDeletion(actor, input, h))).rejects.toThrow();
    expect(await sub(o.id)).toEqual(before);
    expect(await del(o.id)).toBeNull();
  }

  it("rifiuta senza scrivere: non-owner, token API, nome sbagliato, password sbagliata", async () => {
    const o = await makeOrg("refuse");
    await expectRefusedUntouched(o, { ...o.actor, role: "admin" }, { confirmName: o.name });
    await expectRefusedUntouched(o, { ...o.actor, via: "api" }, { confirmName: o.name });
    await expectRefusedUntouched(o, o.actor, { confirmName: "Altro nome" });
    await expectRefusedUntouched(o, o.actor, { confirmName: undefined });
    const failing = vi.fn(async () => {
      throw new Error("Password non corretta");
    });
    await expectRefusedUntouched(o, o.actor, { confirmName: o.name }, { confirm: failing });
  });

  it("rifiuta un'azienda sospesa e l'esecuzione spenta", async () => {
    const sus = await makeOrg("susp", "suspended");
    await expectRefusedUntouched(sus, sus.actor, { confirmName: sus.name });
    const o = await makeOrg("off");
    await setSettings({ deletionRunEnabled: false });
    await expectRefusedUntouched(o, o.actor, { confirmName: o.name });
  });

  it("rifiuta senza posta o senza APP_URL pubblico", async () => {
    const o = await makeOrg("nomail");
    delete process.env.SMTP_HOST;
    await expectRefusedUntouched(o, o.actor, { confirmName: o.name });
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.APP_URL = "http://localhost:3000";
    await expectRefusedUntouched(o, o.actor, { confirmName: o.name });
  });

  it("rifiuta default-organization", async () => {
    const before = await platformDb.subscription.findUnique({ where: { organizationId: DEFAULT_ORGANIZATION_ID } });
    const actor = { id: "x", role: "owner", isActive: true, via: "ui" } as AuthUser;
    await expect(withOrganization(DEFAULT_ORGANIZATION_ID, () => requestOrganizationDeletion(actor, { confirmName: "x" }, hooks))).rejects.toThrow("default");
    await expect(
      startOrganizationDeletionByPlatform(admin, DEFAULT_ORGANIZATION_ID, { reason: "r", confirmName: "x" }),
    ).rejects.toThrow("default");
    expect(await platformDb.subscription.findUnique({ where: { organizationId: DEFAULT_ORGANIZATION_ID } })).toEqual(before);
    expect(await platformDb.organizationDeletion.count({ where: { organizationId: DEFAULT_ORGANIZATION_ID } })).toBe(0);
  });
});

describe("startOrganizationDeletionByPlatform", () => {
  it("ammette un'azienda sospesa, con motivo e nome, e scrive l'amministratore nel registro", async () => {
    const o = await makeOrg("plat", "suspended");
    const r = await startOrganizationDeletionByPlatform(admin, o.id, { reason: "Richiesta del cliente", confirmName: o.name, graceHours: 24 }, { now: new Date(Date.now()) });
    expect(r.scheduledFor.getTime()).toBeGreaterThan(Date.now() + 23.9 * 3600 * 1000);
    expect(r.scheduledFor.getTime()).toBeLessThan(Date.now() + 24.1 * 3600 * 1000);
    expect(await del(o.id)).toMatchObject({ origin: "platform", previousStatus: "suspended", state: "scheduled" });
    expect((await sub(o.id)).status).toBe("deleting");
    const plat = await platformDb.platformAuditLog.findMany({ where: { organizationId: o.id } });
    expect(plat[0]).toMatchObject({ action: "organization.deletion_started", actorUserId: "admin-test", reason: "Richiesta del cliente" });
    expect(plat.some((r) => r.action === "organization.deletion_requested")).toBe(false);
  });

  it("graceHours fuori da 24 e deletionGraceDays * 24 e' rifiutato", async () => {
    const o = await makeOrg("plat-hours");
    for (const graceHours of [2, 0, 30 * 24 + 1, Number.NaN, 1e12]) {
      await expect(startOrganizationDeletionByPlatform(admin, o.id, { reason: "r", confirmName: o.name, graceHours })).rejects.toThrow("tra 24 e 720");
    }
    expect(await del(o.id)).toBeNull();
  });

  it("senza motivo o con nome sbagliato e' rifiutata", async () => {
    const o = await makeOrg("plat-bad");
    await expect(startOrganizationDeletionByPlatform(admin, o.id, { reason: " ", confirmName: o.name })).rejects.toThrow("motivo");
    await expect(startOrganizationDeletionByPlatform(admin, o.id, { reason: "r", confirmName: "no" })).rejects.toThrow("nome");
    expect(await del(o.id)).toBeNull();
  });

  it("con l'esecuzione spenta o senza posta e' rifiutata col messaggio fissato", async () => {
    const o = await makeOrg("plat-off");
    await setSettings({ deletionRunEnabled: false });
    await expect(startOrganizationDeletionByPlatform(admin, o.id, { reason: "r", confirmName: o.name })).rejects.toThrow(
      "Accendi l'esecuzione delle cancellazioni prima di avviarne una",
    );
    await setSettings({ deletionRunEnabled: true });
    delete process.env.SMTP_HOST;
    await expect(startOrganizationDeletionByPlatform(admin, o.id, { reason: "r", confirmName: o.name })).rejects.toThrow(
      "Accendi l'esecuzione",
    );
    expect(await del(o.id)).toBeNull();
    expect((await sub(o.id)).status).toBe("active");
  });
});

describe("annullo", () => {
  for (const status of ["trial", "active"] as const) {
    it(`l'owner annulla e ${status} torna com'era, con le date uguali e nessun'altra riga toccata`, async () => {
      const o = await makeOrg(`cancel-${status}`, status);
      const subBefore = await sub(o.id);
      const tablesBefore = await snapshot(o.id);
      await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks));
      const onCancelled = vi.fn(async () => undefined);
      await asOwner(o, () => cancelOrganizationDeletion(o.actor, { onCancelled }));
      expect(onCancelled).toHaveBeenCalledWith({ organizationId: o.id, origin: "owner" });
      const after = await sub(o.id);
      expect(after.status).toBe(status);
      expect({ ...after, updatedAt: null }).toEqual({ ...subBefore, updatedAt: null });
      expect(await snapshot(o.id)).toEqual(tablesBefore);
      const plat = await platformDb.platformAuditLog.findMany({ where: { organizationId: o.id, action: "organization.deletion_cancelled" } });
      expect(plat).toHaveLength(1);
      expect(plat[0]!.actorEmail).toBeNull();
      expect(await del(o.id)).toMatchObject({ state: "cancelled" });
      expect((await del(o.id))!.cancelledAt).not.toBeNull();
    });
  }

  it("una sospesa avviata dalla piattaforma torna suspended; i consensi revocati non tornano", async () => {
    const o = await makeOrg("cancel-susp", "suspended");
    const grant = await platformDb.supportAccessGrant.create({ data: { organizationId: o.id, grantedById: o.actor.id, expiresAt: new Date(Date.now() + DAY) } });
    await startOrganizationDeletionByPlatform(admin, o.id, { reason: "r", confirmName: o.name });
    await cancelOrganizationDeletionByPlatform(admin, o.id, "Errore nostro");
    expect((await sub(o.id)).status).toBe("suspended");
    expect((await platformDb.supportAccessGrant.findUniqueOrThrow({ where: { id: grant.id } })).revokedAt).not.toBeNull();
    const plat = await platformDb.platformAuditLog.findMany({ where: { organizationId: o.id, action: "organization.deletion_cancelled" } });
    expect(plat).toHaveLength(1);
  });

  it("l'annullo della piattaforma vuole un motivo", async () => {
    const o = await makeOrg("cancel-reason");
    await startOrganizationDeletionByPlatform(admin, o.id, { reason: "r", confirmName: o.name });
    await expect(cancelOrganizationDeletionByPlatform(admin, o.id, "  ")).rejects.toThrow("motivo");
  });

  it("dopo startedAt e' rifiutato e non cambia niente", async () => {
    const o = await makeOrg("cancel-late");
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks));
    await platformDb.organizationDeletion.update({ where: { organizationId: o.id }, data: { startedAt: new Date(), state: "running" } });
    await expect(asOwner(o, () => cancelOrganizationDeletion(o.actor))).rejects.toThrow("gia' iniziata");
    expect((await sub(o.id)).status).toBe("deleting");
    expect(await del(o.id)).toMatchObject({ state: "running" });
  });

  it("una cancellazione riapplicata dopo un ripristino (origin restore) non si annulla, ne' dall'owner ne' dalla piattaforma", async () => {
    const o = await makeOrg("cancel-restore");
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks));
    await platformDb.organizationDeletion.update({ where: { organizationId: o.id }, data: { origin: "restore" } });
    await expect(asOwner(o, () => cancelOrganizationDeletion(o.actor))).rejects.toThrow("ripristino");
    await expect(cancelOrganizationDeletionByPlatform(admin, o.id, "motivo")).rejects.toThrow("ripristino");
    expect((await sub(o.id)).status).toBe("deleting");
    expect(await del(o.id)).toMatchObject({ state: "scheduled", origin: "restore" });
  });

  it("senza richiesta non c'e' niente da annullare", async () => {
    const o = await makeOrg("cancel-none");
    await expect(asOwner(o, () => cancelOrganizationDeletion(o.actor))).rejects.toThrow("nessuna cancellazione");
  });

  it("annulla e richiedi di nuovo funziona, sulla stessa riga", async () => {
    const o = await makeOrg("again");
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks));
    await asOwner(o, () => cancelOrganizationDeletion(o.actor));
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks));
    expect(await platformDb.organizationDeletion.count({ where: { organizationId: o.id } })).toBe(1);
    expect(await del(o.id)).toMatchObject({ state: "scheduled", cancelledAt: null, attempts: 0 });
    expect((await sub(o.id)).status).toBe("deleting");
  });

  it("l'annullo dell'owner rifiuta chi non e' owner e i token", async () => {
    const o = await makeOrg("cancel-perm");
    await asOwner(o, () => requestOrganizationDeletion(o.actor, { confirmName: o.name }, hooks));
    await expect(asOwner(o, () => cancelOrganizationDeletion({ ...o.actor, role: "member" }))).rejects.toThrow();
    await expect(asOwner(o, () => cancelOrganizationDeletion({ ...o.actor, via: "api" }))).rejects.toThrow();
    expect((await sub(o.id)).status).toBe("deleting");
  });
});
