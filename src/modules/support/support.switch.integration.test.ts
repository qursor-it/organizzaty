import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { seedSupportWorld, type SupportWorld } from "@/tests/integration/support-world";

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

import { setSupportAccessEnabled } from "@/modules/platform/platform.service";
import { SUPPORT_COOKIE } from "./support.constants";
import { findActiveGrant } from "./support.platform.repository";
import { clearSupportCache, resolveSupportSession } from "./support.session";
import { clearEndedSessions, startSupportSession } from "./support.session.service";
import { getSupportAccess, grantSupportAccess, isSupportAccessEnabled } from "./support.service";

/**
 * L'interruttore dell'accesso del supporto, per azienda: spento di default, lo decide la piattaforma.
 * Spento: nessun consenso, nessun ingresso, nessuna scheda. Spegnerlo revoca i consensi vivi e fa
 * cadere la sessione aperta alla richiesta dopo.
 */

const REASON = "Richiesta del cliente per il test";
const admin = { id: `zinteg-sw-${randomUUID()}`, email: "zinteg-switch@test.local", name: "Admin Prova" } as unknown as PlatformAdminActor;
let world: SupportWorld;
let offOrgId = "";
let offOwner: AuthUser;
const offUserIds: string[] = [];

const inOff = <T>(fn: () => Promise<T>) => withOrganization(offOrgId, fn);
const flag = (organizationId: string) =>
  platformDb.subscription.findUniqueOrThrow({ where: { organizationId }, select: { supportAccessEnabled: true } }).then((s) => s.supportAccessEnabled);

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  world = await seedSupportWorld();
  // Un'azienda con l'interruttore al valore predefinito.
  offOrgId = (await createTestOrganization({ data: { name: `ZIntegTest Interruttore ${randomUUID().slice(0, 8)}` } })).id;
  const id = `u-zinteg-sw-${randomUUID()}`;
  await platformDb.user.create({
    data: { id, name: "Owner Spento", email: `${id}@test.local`, isActive: true, memberships: { create: { organizationId: offOrgId, role: Role.owner } } },
  });
  offUserIds.push(id);
  offOwner = { id, role: Role.owner, isActive: true };
}, 60_000);

afterAll(async () => {
  await platformDb.supportAccessGrant.deleteMany({ where: { organizationId: offOrgId } });
  await platformDb.membership.deleteMany({ where: { userId: { in: offUserIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: offUserIds } } });
  await deleteTestOrganizations({ where: { id: offOrgId } });
  await world.cleanup();
  await disconnectDb();
}, 60_000);

beforeEach(() => {
  jar.clear();
  sent.length = 0;
  clearSupportCache();
  clearEndedSessions();
  auth.mockResolvedValue(world.session());
  jar.set("authjs.session-token", "sessione-prova");
});

afterEach(async () => {
  await platformDb.supportAccessGrant.deleteMany({ where: { organizationId: offOrgId } });
  await platformDb.subscription.update({ where: { organizationId: offOrgId }, data: { supportAccessEnabled: false } });
  await platformDb.subscription.update({ where: { organizationId: world.clientOrgId }, data: { supportAccessEnabled: true } });
  await platformDb.supportAccessGrant.update({
    where: { id: world.grantId },
    data: { revokedAt: null, revokedById: null, expiresAt: new Date(Date.now() + 72 * 3_600_000) },
  });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: [...world.orgIds, offOrgId] } } });
});

describe("interruttore spento (predefinito)", () => {
  it("una azienda nuova nasce con l'interruttore spento", async () => {
    expect(await flag(offOrgId)).toBe(false);
    expect(await inOff(() => isSupportAccessEnabled())).toBe(false);
  });

  it("l'owner non puo' creare il consenso, nemmeno chiamando il servizio direttamente", async () => {
    await expect(inOff(() => grantSupportAccess(offOwner))).rejects.toBeInstanceOf(ConflictError);
    expect(await platformDb.supportAccessGrant.count({ where: { organizationId: offOrgId } })).toBe(0);
    expect(await inOff(() => getSupportAccess(offOwner))).toBeNull();
  });

  it("un consenso gia' in tabella non vale: ne' per il pannello ne' per l'ingresso", async () => {
    await platformDb.supportAccessGrant.create({
      data: { organizationId: offOrgId, grantedById: offOwner.id, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    expect(await findActiveGrant(offOrgId)).toBeNull();
    const operator = { id: world.adminId, email: "operatore@test.local", name: "Operatore Prova" } as unknown as PlatformAdminActor;
    await expect(startSupportSession(operator, { organizationId: offOrgId, reason: "Ticket 99" })).rejects.toThrow(/spento/);
    expect(await platformDb.auditLog.count({ where: { organizationId: offOrgId, action: "support.session_started" } })).toBe(0);
  });
});

describe("interruttore acceso", () => {
  it("la piattaforma lo accende: la scheda c'e', l'owner da' il consenso, il pannello lo vede", async () => {
    await setSupportAccessEnabled(admin, offOrgId, true, REASON);
    expect(await flag(offOrgId)).toBe(true);
    expect(await inOff(() => isSupportAccessEnabled())).toBe(true);
    const view = await inOff(() => grantSupportAccess(offOwner));
    expect((await findActiveGrant(offOrgId))?.id).toBe(view.id);
    const rows = await platformDb.platformAuditLog.findMany({ where: { organizationId: offOrgId, action: "support.access_enabled" }, orderBy: { createdAt: "desc" } });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0]).toMatchObject({ actorUserId: admin.id, entityType: "Subscription", reason: REASON });
    // Accendere non scrive niente nel registro del cliente e non manda email.
    expect(await platformDb.auditLog.count({ where: { organizationId: offOrgId, action: { startsWith: "subscription." } } })).toBe(0);
    expect(sent.filter((m) => m.subject.includes("revocato"))).toHaveLength(0);
  });

  it("accendere due volte non scrive due righe", async () => {
    // Il registro di piattaforma e' append-only: si conta la differenza.
    const count = () => platformDb.platformAuditLog.count({ where: { organizationId: offOrgId, action: "support.access_enabled" } });
    const before = await count();
    await setSupportAccessEnabled(admin, offOrgId, true, REASON);
    await setSupportAccessEnabled(admin, offOrgId, true, REASON);
    expect((await count()) - before).toBe(1);
  });
});

describe("un consenso vale solo se dato con l'interruttore acceso", () => {
  it("riaccensione con un consenso vecchio: non vale piu', e' revocato dalla piattaforma, senza email", async () => {
    // Un consenso di prima dell'interruttore (o rimasto da una corsa): vivo in tabella, interruttore spento.
    const old = await platformDb.supportAccessGrant.create({
      data: { organizationId: offOrgId, grantedById: offOwner.id, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await setSupportAccessEnabled(admin, offOrgId, true, REASON);
    expect(await findActiveGrant(offOrgId)).toBeNull();
    const after = await platformDb.supportAccessGrant.findUniqueOrThrow({ where: { id: old.id } });
    expect(after.revokedAt).not.toBeNull();
    expect(after.revokedById).toBeNull();
    expect(sent).toHaveLength(0);
    // L'owner ne da' uno nuovo e quello vale.
    const view = await inOff(() => grantSupportAccess(offOwner));
    expect((await findActiveGrant(offOrgId))?.id).toBe(view.id);
  });

  it("consenso e spegnimento in parallelo: dopo una riaccensione nessun consenso vivo", async () => {
    await setSupportAccessEnabled(admin, offOrgId, true, REASON);
    for (let i = 0; i < 5; i++) {
      await Promise.allSettled([inOff(() => grantSupportAccess(offOwner)), setSupportAccessEnabled(admin, offOrgId, false, REASON)]);
      await setSupportAccessEnabled(admin, offOrgId, true, REASON);
      expect(await findActiveGrant(offOrgId)).toBeNull();
      expect(await platformDb.supportAccessGrant.count({ where: { organizationId: offOrgId, revokedAt: null } })).toBe(0);
    }
  });
});

describe("spegnere con consenso vivo e sessione aperta", () => {
  it("revoca il consenso (dalla piattaforma), scrive la riga, avvisa gli owner e la sessione cade alla richiesta dopo", async () => {
    jar.set(SUPPORT_COOKIE, world.cookie());
    expect((await resolveSupportSession())?.organizationId).toBe(world.clientOrgId);

    const result = await setSupportAccessEnabled(admin, world.clientOrgId, false, REASON);
    expect(result.revokedGrants).toBe(1);
    expect(await flag(world.clientOrgId)).toBe(false);

    const grant = await platformDb.supportAccessGrant.findUniqueOrThrow({ where: { id: world.grantId } });
    expect(grant.revokedAt).not.toBeNull();
    expect(grant.revokedById).toBeNull();
    const [row] = await platformDb.platformAuditLog.findMany({ where: { organizationId: world.clientOrgId, action: "support.access_disabled" } });
    expect(row).toMatchObject({ actorUserId: admin.id, reason: REASON });
    expect(row!.after).toMatchObject({ supportAccessEnabled: false, revokedGrants: 1 });
    expect(sent.filter((m) => m.subject.includes("revocato")).length).toBeGreaterThanOrEqual(1);

    // La richiesta dopo (passata la cache di pochi secondi) non ha piu' la sessione, e il cookie si cancella.
    clearSupportCache();
    expect(await resolveSupportSession()).toBeNull();
    expect(jar.has(SUPPORT_COOKIE)).toBe(false);
    expect(
      await platformDb.platformAuditLog.count({ where: { organizationId: world.clientOrgId, action: "support.session_ended", reason: "accesso del supporto spento" } }),
    ).toBeGreaterThanOrEqual(1);
  });

  it("spento senza consenso vivo: nessuna revoca e nessuna email", async () => {
    await platformDb.supportAccessGrant.update({ where: { id: world.grantId }, data: { revokedAt: new Date() } });
    const result = await setSupportAccessEnabled(admin, world.clientOrgId, false, REASON);
    expect(result.revokedGrants).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("con l'interruttore spento anche un cookie valido e un consenso vivo non aprono la sessione", async () => {
    await platformDb.subscription.update({ where: { organizationId: world.clientOrgId }, data: { supportAccessEnabled: false } });
    jar.set(SUPPORT_COOKIE, world.cookie());
    expect(await resolveSupportSession()).toBeNull();
  });
});

describe("l'owner non puo' accendere l'interruttore", () => {
  // Con i ruoli veri (hub_app) la tabella e' in sola lettura; senza ruoli il test non ha senso.
  it.skipIf(!process.env.DATABASE_URL_APP)("hub_app non scrive Subscription", async () => {
    await expect(
      inOff(() => prisma.subscription.updateMany({ data: { supportAccessEnabled: true } })),
    ).rejects.toThrow();
    expect(await flag(offOrgId)).toBe(false);
  });

  it("nessuna azione d'azienda ha l'interruttore tra i campi che scrive", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "generated") continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\./.test(name) && readFileSync(path, "utf8").includes("supportAccessEnabled")) hits.push(path.replace(/\\/g, "/"));
      }
    };
    walk(join(process.cwd(), "src"));
    const allowed = [
      "src/generated/",
      "src/modules/platform/",
      "src/modules/support/support.platform.repository.ts",
      "src/modules/support/support.repository.ts",
      "src/app/piattaforma/",
      "src/tests/",
    ];
    expect(hits.filter((h) => !allowed.some((a) => h.includes(a)))).toEqual([]);
  }, 30_000);
});
