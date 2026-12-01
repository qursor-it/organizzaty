import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { withOrganization } from "@/lib/organization-context";
import { listAuditLogs } from "@/modules/audit/audit.service";
import { sourceUserIds } from "@/modules/exports/export.scratch";
import { seedSupportWorld, TEST_SECRET, type SupportWorld } from "@/tests/integration/support-world";

const { jar, auth } = vi.hoisted(() => ({ jar: new Map<string, string>(), auth: vi.fn() }));
vi.mock("next/headers", async () => {
  const { makeCookieStore } = await import("@/tests/integration/support-world");
  return { headers: vi.fn(async () => new Headers()), cookies: vi.fn(async () => makeCookieStore(jar)) };
});
vi.mock("@/auth", () => ({ auth }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const sent = vi.hoisted(() => [] as { kind: string; to: string; subject: string; text: string; html: string }[]);
vi.mock("@/modules/mailer/mail-queue", () => ({ enqueueMail: (m: (typeof sent)[number]) => void sent.push(m) }));

import { SUPPORT_COOKIE } from "./support.constants";
import { verifySupportCookie } from "./support.cookie";
import { clearSupportCache } from "./support.session";
import { clearEndedSessions, startSupportSession } from "./support.session.service";
import { listSupportEntries } from "./support.service";

/**
 * Ingresso e uscita della sessione di supporto: consenso, registri dei due lati, email agli owner,
 * uscita con il pulsante e uscita automatica (una riga sola).
 */

let world: SupportWorld;
let admin: PlatformAdminActor;
let owner2Id = "";

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  world = await seedSupportWorld();
  admin = { id: world.adminId, email: "operatore@test.local", name: "Operatore Prova" } as PlatformAdminActor;
  owner2Id = `u-zinteg-sup15-${Date.now()}-o2`;
  await platformDb.user.create({
    data: {
      id: owner2Id,
      name: "Secondo Owner",
      email: `${owner2Id}@test.local`,
      isActive: true,
      memberships: { create: { organizationId: world.clientOrgId, role: Role.owner } },
    },
  });
  world.userIds.push(owner2Id);
  const { auth: warm } = await import("@/auth");
  void warm;
}, 60_000);

afterAll(async () => {
  await world.cleanup();
  await disconnectDb();
});

beforeEach(() => {
  jar.clear();
  sent.length = 0;
  clearSupportCache();
  clearEndedSessions();
  auth.mockResolvedValue(world.session());
  jar.set("authjs.session-token", "sessione-prova");
});

afterEach(async () => {
  await platformDb.supportAccessGrant.update({
    where: { id: world.grantId },
    data: { revokedAt: null, revokedById: null, expiresAt: new Date(Date.now() + 72 * 3_600_000), lastEntryAt: null },
  });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: world.orgIds } } });
});

const clientAudit = (action: string) =>
  platformDb.auditLog.findMany({ where: { organizationId: world.clientOrgId, action }, orderBy: { createdAt: "asc" } });
const platformAudit = (action: string) =>
  platformDb.platformAuditLog.findMany({
    where: { organizationId: world.clientOrgId, action, actorUserId: world.adminId },
    orderBy: { createdAt: "desc" },
    take: 5,
  });

describe("1. ingresso senza consenso", () => {
  it("senza consenso vivo l'ingresso e' rifiutato, il cookie non nasce e niente si scrive", async () => {
    await platformDb.supportAccessGrant.update({ where: { id: world.grantId }, data: { revokedAt: new Date() } });
    await expect(startSupportSession(admin, { organizationId: world.clientOrgId, reason: "Ticket 42" })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await clientAudit("support.session_started")).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("consenso scaduto o azienda senza consenso: rifiutato", async () => {
    await platformDb.supportAccessGrant.update({ where: { id: world.grantId }, data: { expiresAt: new Date(Date.now() - 1) } });
    await expect(startSupportSession(admin, { organizationId: world.clientOrgId, reason: "Ticket 42" })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(startSupportSession(admin, { organizationId: world.otherOrgId, reason: "Ticket 42" })).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("il motivo e' obbligatorio", async () => {
    await expect(startSupportSession(admin, { organizationId: world.clientOrgId, reason: "  a " })).rejects.toThrow(/motivo/i);
    expect(await clientAudit("support.session_started")).toHaveLength(0);
  });
});

describe("8. ingresso: registri ed email", () => {
  it("scrive l'ingresso nel registro del cliente e in quello di piattaforma, con motivo e operatore", async () => {
    const started = await startSupportSession(admin, { organizationId: world.clientOrgId, reason: "Ticket 42: fattura mancante" });
    const payload = verifySupportCookie(started.cookie, TEST_SECRET);
    expect(payload).toMatchObject({ adminId: world.adminId, organizationId: world.clientOrgId, grantId: world.grantId });
    // exp = minimo tra il consenso (72 ore) e 8 ore.
    expect((payload?.exp ?? 0) - Date.now()).toBeLessThanOrEqual(8 * 3_600_000);
    expect((payload?.exp ?? 0) - Date.now()).toBeGreaterThan(7.9 * 3_600_000);
    // Il cookie vive un'ora oltre `exp`, cosi' la richiesta dopo la scadenza scrive la fine.
    expect(started.maxAgeSeconds).toBeGreaterThan(8 * 3600);
    expect(started.maxAgeSeconds).toBeLessThanOrEqual(9 * 3600);

    const rows = await clientAudit("support.session_started");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: null, entityType: "SupportAccessGrant", entityId: world.grantId, channel: "support" });
    expect(rows[0].after).toMatchObject({ reason: "Ticket 42: fattura mancante", operatorName: "Operatore Prova" });
    const platformRows = await platformAudit("support.session_started");
    expect(platformRows[0]?.reason).toBe("Ticket 42: fattura mancante");
    const grant = await platformDb.supportAccessGrant.findUnique({ where: { id: world.grantId } });
    expect(grant?.lastEntryAt).not.toBeNull();
    // L'operatore non e' tra gli utenti dell'archivio del cliente (nome, email, ultimo accesso).
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      expect(await sourceUserIds(db, world.clientOrgId)).not.toContain(world.adminId);
    } finally {
      await db.end();
    }
    // Il cookie non e' mai nei registri.
    expect(JSON.stringify(rows) + JSON.stringify(platformRows)).not.toContain(started.cookie);
  });

  it("con un consenso che scade presto il cookie scade con lui", async () => {
    const expiresAt = new Date(Date.now() + 2 * 3_600_000);
    await platformDb.supportAccessGrant.update({ where: { id: world.grantId }, data: { expiresAt } });
    const started = await startSupportSession(admin, { organizationId: world.clientOrgId, reason: "Ticket 43" });
    expect(verifySupportCookie(started.cookie, TEST_SECRET)?.exp).toBe(expiresAt.getTime());
  });

  it("l'ingresso e' visibile all'owner nella pagina Audit e tra gli ingressi del consenso", async () => {
    await startSupportSession(admin, { organizationId: world.clientOrgId, reason: "Ticket 44" });
    await withOrganization(world.clientOrgId, async () => {
      const owner = { id: world.ownerId, role: Role.owner, isActive: true };
      const page = await listAuditLogs(owner, { action: "support.session_started" });
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({ userName: "Operatore Prova", channel: "support" });
      expect(JSON.stringify(page.items[0].after)).toContain("Ticket 44");
      expect(await listSupportEntries(owner)).toHaveLength(1);
    });
  });

  it("avvisa tutti gli owner dell'azienda con l'email del supporto", async () => {
    await startSupportSession(admin, { organizationId: world.clientOrgId, reason: "Ticket 45" });
    expect(sent).toHaveLength(2);
    expect(sent.every((m) => m.kind === "support_access")).toBe(true);
    expect(sent.map((m) => m.to).sort()).toEqual(
      (await platformDb.user.findMany({ where: { id: { in: [world.ownerId, owner2Id] } }, select: { email: true } }))
        .map((u) => u.email)
        .sort(),
    );
    expect(sent[0].subject).toMatch(/operatore del supporto/i);
    expect(sent[0].text).toContain("sola lettura");
    expect(sent[0].text).toContain("Ticket 45");
  });
});

describe("8. uscita", () => {
  it("il pulsante cancella il cookie e scrive la fine nei due registri, una volta sola", async () => {
    const started = await startSupportSession(admin, { organizationId: world.clientOrgId, reason: "Ticket 46" });
    jar.set(SUPPORT_COOKIE, started.cookie);
    const { POST } = await import("@/app/api/support/exit/route");
    const res = await POST();
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(`/piattaforma/aziende/${world.clientOrgId}`);
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
    // Un secondo "Esci" (doppio clic), anche da un altro processo (memoria vuota): la query sul registro lo ferma.
    clearEndedSessions();
    jar.set(SUPPORT_COOKIE, started.cookie);
    await POST();
    const ended = await clientAudit("support.session_ended");
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ userId: null, channel: "support" });
    expect(ended[0].after).toMatchObject({ operatorName: "Operatore Prova" });
    expect((await platformAudit("support.session_ended")).length).toBeGreaterThanOrEqual(1);
  });

  it("la revoca dopo l'ingresso porta all'uscita automatica con la stessa riga, una volta sola", async () => {
    const started = await startSupportSession(admin, { organizationId: world.clientOrgId, reason: "Ticket 47" });
    jar.set(SUPPORT_COOKIE, started.cookie);
    const { getCurrentUser } = await import("@/lib/auth");
    expect((await getCurrentUser())?.via).toBe("support");
    await platformDb.supportAccessGrant.update({ where: { id: world.grantId }, data: { revokedAt: new Date() } });
    for (let i = 0; i < 3; i++) {
      clearSupportCache();
      jar.set(SUPPORT_COOKIE, started.cookie);
      expect((await getCurrentUser())?.via).toBe("ui");
    }
    expect(await clientAudit("support.session_ended")).toHaveLength(1);
  });
});
