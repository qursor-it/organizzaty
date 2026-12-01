import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import { ConflictError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganizations, enableSupportAccess } from "@/tests/integration/organizations";

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const sent = vi.hoisted(() => [] as { kind: string; to: string; subject: string; text: string; html: string }[]);
vi.mock("@/modules/mailer/mail-queue", () => ({ enqueueMail: (m: (typeof sent)[number]) => void sent.push(m) }));

import * as repoModule from "./support.repository";
import { findActiveGrant, getSupportAccess, grantSupportAccess, listSupportEntries, revokeSupportAccess, SUPPORT_ACCESS_HOURS } from "./support.service";

const tag = randomUUID().slice(0, 8);
let A = "";
let B = "";
let owner: AuthUser;
let owner2: AuthUser;
let admin: AuthUser;
let member: AuthUser;
let ownerB: AuthUser;
const userIds: string[] = [];
const orgIds: string[] = [];
const inA = <T>(fn: () => Promise<T>) => withOrganization(A, fn);
const inB = <T>(fn: () => Promise<T>) => withOrganization(B, fn);

async function seedUser(name: string, organizationId: string, role: Role, isActive = true): Promise<AuthUser> {
  const id = `u-zinteg-sup-${randomUUID()}`;
  await platformDb.user.create({
    data: { id, name, email: `${id}@test.local`, isActive, memberships: { create: { organizationId, role } } },
  });
  userIds.push(id);
  return { id, role, isActive };
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  A = (await createTestOrganization({ data: { name: `ZIntegTest Supporto A ${tag}` } })).id;
  B = (await createTestOrganization({ data: { name: `ZIntegTest Supporto B ${tag}` } })).id;
  orgIds.push(A, B);
  await enableSupportAccess(A, B);
  owner = await seedUser("Anna Owner", A, Role.owner);
  owner2 = await seedUser("Luca Owner", A, Role.owner);
  await seedUser("Ex Owner", A, Role.owner, false);
  admin = await seedUser("Bruno Admin", A, Role.admin);
  member = await seedUser("Mia Member", A, Role.member);
  ownerB = await seedUser("Carla Altrove", B, Role.owner);
}, 60_000);

afterEach(async () => {
  sent.length = 0;
  await platformDb.supportAccessGrant.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
});

afterAll(async () => {
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
});

describe("consenso del supporto", () => {
  it("solo l'owner attiva e revoca; admin e member ricevono PermissionDeniedError", async () => {
    for (const who of [admin, member]) {
      await expect(inA(() => grantSupportAccess(who))).rejects.toBeInstanceOf(PermissionDeniedError);
      await expect(inA(() => revokeSupportAccess(who))).rejects.toBeInstanceOf(PermissionDeniedError);
    }
    expect(await platformDb.supportAccessGrant.count({ where: { organizationId: A } })).toBe(0);
  });

  it("la scadenza e' grantedAt + 72 ore, calcolata dal server, e l'audit non porta dati", async () => {
    const view = await inA(() => grantSupportAccess(owner));
    expect(SUPPORT_ACCESS_HOURS).toBe(72);
    expect(view.expiresAt.getTime() - view.grantedAt.getTime()).toBe(72 * 3600 * 1000);
    expect(view.grantedByName).toBe("Anna Owner");
    const log = await platformDb.auditLog.findFirstOrThrow({ where: { organizationId: A, action: "support.access_granted" } });
    expect(log.userId).toBe(owner.id);
    expect(log.entityId).toBe(view.id);
  });

  it("un secondo consenso con uno attivo lo rinnova senza accumulare", async () => {
    const first = await inA(() => grantSupportAccess(owner));
    const second = await inA(() => grantSupportAccess(owner2));
    expect(second.id).not.toBe(first.id);
    const rows = await platformDb.supportAccessGrant.findMany({ where: { organizationId: A } });
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.revokedAt === null)).toHaveLength(1);
    expect((await inA(() => getSupportAccess(admin)))?.id).toBe(second.id);
  });

  it("il database rifiuta un secondo consenso vivo della stessa azienda", async () => {
    const base = { organizationId: A, grantedById: owner.id, expiresAt: new Date(Date.now() + 3600_000) };
    await platformDb.supportAccessGrant.create({ data: base });
    await expect(platformDb.supportAccessGrant.create({ data: base })).rejects.toMatchObject({ code: "P2002" });
    // Un consenso revocato non conta, e un'altra azienda ha il suo.
    await platformDb.supportAccessGrant.create({ data: { ...base, revokedAt: new Date() } });
    await platformDb.supportAccessGrant.create({ data: { ...base, organizationId: B } });
    expect(await platformDb.supportAccessGrant.count({ where: { organizationId: A, revokedAt: null } })).toBe(1);
  });

  it("due concessioni insieme lasciano una sola riga viva; l'eventuale perdente e' un Conflict", async () => {
    const results = await Promise.allSettled([owner, owner2, owner, owner2].map((who) => inA(() => grantSupportAccess(who))));
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(ConflictError);
    expect(await platformDb.supportAccessGrant.count({ where: { organizationId: A, revokedAt: null } })).toBe(1);
  });

  it("se la riga viva compare tra la revoca e la creazione, la concessione risponde Conflict (P2002 dell'indice)", async () => {
    const live = await platformDb.supportAccessGrant.create({
      data: { organizationId: A, grantedById: owner.id, expiresAt: new Date(Date.now() + 3600_000) },
    });
    // La revoca non vede niente: come se l'altra concessione fosse scritta subito dopo di lei.
    const spy = vi.spyOn(repoModule, "revokeActive").mockResolvedValue(0);
    try {
      await expect(inA(() => grantSupportAccess(owner))).rejects.toBeInstanceOf(ConflictError);
    } finally {
      spy.mockRestore();
    }
    const rows = await platformDb.supportAccessGrant.findMany({ where: { organizationId: A } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(live.id);
    expect(rows[0]!.revokedAt).toBeNull();
  });

  it("concedere con un consenso scaduto e mai revocato funziona (l'indice lo vede ancora vivo)", async () => {
    const past = new Date(Date.now() - 3600_000);
    const old = await platformDb.supportAccessGrant.create({
      data: { organizationId: A, grantedById: owner.id, grantedAt: new Date(past.getTime() - 72 * 3600_000), expiresAt: past },
    });
    const fresh = await inA(() => grantSupportAccess(owner));
    expect(fresh.id).not.toBe(old.id);
    expect(await platformDb.supportAccessGrant.count({ where: { organizationId: A, revokedAt: null } })).toBe(1);
    expect((await inA(() => getSupportAccess(owner)))?.id).toBe(fresh.id);
  });

  it("revocare vale subito e scrive l'audit; revocare di nuovo non fa niente", async () => {
    await inA(() => grantSupportAccess(owner));
    await inA(() => revokeSupportAccess(owner2));
    expect(await findActiveGrant(A)).toBeNull();
    expect(await inA(() => getSupportAccess(owner))).toBeNull();
    await inA(() => revokeSupportAccess(owner));
    expect(await platformDb.auditLog.count({ where: { organizationId: A, action: "support.access_revoked" } })).toBe(1);
  });

  it("revocare un consenso gia' scaduto e' un no-op", async () => {
    const past = new Date(Date.now() - 3600_000);
    const row = await platformDb.supportAccessGrant.create({
      data: { organizationId: A, grantedById: owner.id, grantedAt: new Date(past.getTime() - 72 * 3600_000), expiresAt: past },
    });
    await inA(() => revokeSupportAccess(owner));
    expect((await platformDb.supportAccessGrant.findUniqueOrThrow({ where: { id: row.id } })).revokedAt).toBeNull();
    expect(await platformDb.auditLog.count({ where: { organizationId: A, action: "support.access_revoked" } })).toBe(0);
    expect(await inA(() => getSupportAccess(owner))).toBeNull();
    expect(await findActiveGrant(A)).toBeNull();
  });

  it("isolamento A/B: un owner non vede i consensi di un'altra azienda", async () => {
    await inA(() => grantSupportAccess(owner));
    expect(await inB(() => getSupportAccess(ownerB))).toBeNull();
    await inB(() => revokeSupportAccess(ownerB));
    expect(await findActiveGrant(A)).not.toBeNull();
    expect(await findActiveGrant(B)).toBeNull();
    const visible = await inB(() => repoModule.findActive(new Date()));
    expect(visible).toBeNull();
  });

  it("nessun metodo del repository cambia expiresAt di una riga esistente", async () => {
    expect(Object.keys(repoModule).sort()).toEqual(["create", "findActive", "isSupportEnabled", "listEntries", "namesByUserId", "revokeActive"]);
    const row = await inA(() => grantSupportAccess(owner));
    await inA(() => revokeSupportAccess(owner));
    const after = await platformDb.supportAccessGrant.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.expiresAt.getTime()).toBe(row.expiresAt.getTime());
  });

  it("le email vanno a tutti gli owner attivi, con testo fisso e senza link", async () => {
    await inA(() => grantSupportAccess(owner));
    await inA(() => revokeSupportAccess(owner));
    const granted = sent.filter((m) => m.subject.includes("attivato"));
    const revoked = sent.filter((m) => m.subject.includes("revocato"));
    expect(granted).toHaveLength(2);
    expect(revoked).toHaveLength(2);
    expect(sent.every((m) => m.kind === "support_access")).toBe(true);
    expect(new Set(granted.map((m) => m.to)).size).toBe(2);
    for (const m of sent) {
      expect(m.text).not.toMatch(/https?:\/\//);
      expect(m.html).not.toMatch(/href=/);
    }
    expect(granted[0]!.text).toContain("Anna Owner");
  });

  it("l'elenco degli ingressi legge le righe support.session_started", async () => {
    expect(await inA(() => listSupportEntries(admin))).toEqual([]);
    await platformDb.auditLog.create({
      data: { organizationId: A, action: "support.session_started", entityType: "SupportAccessGrant", entityId: "x" },
    });
    expect(await inA(() => listSupportEntries(owner))).toHaveLength(1);
    expect(await inB(() => listSupportEntries(ownerB))).toHaveLength(0);
    await expect(inA(() => listSupportEntries(member))).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
