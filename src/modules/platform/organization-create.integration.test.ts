import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Creazione di un'azienda dal pannello con il primo owner su invito, sul database vero e senza
 * SMTP (il link torna una volta all'amministratore): tutto o niente, un solo invito vivo per
 * indirizzo, l'invito della piattaforma vale finche' chi l'ha emesso e' amministratore.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

import { acceptInvitationWithPassword, peekInvitation } from "@/modules/invitations/invitation.accept";
import { getEntitlements, invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { login } from "@/modules/users/user.service";
import { createOrganizationWithOwner } from "./organization-create.service";

const tag = randomUUID().slice(0, 8);
const PASSWORD = "Password123";
const ADMIN_ID = `u-zinteg-create-admin-${tag}`;
const admin = { id: ADMIN_ID, email: `admin-${tag}@test.local`, name: "Admin" } as unknown as PlatformAdminActor;
const orgIds: string[] = [];
const userEmails: string[] = [];
let n = 0;

const emailOf = () => `create-${tag}-${n++}@test.local`;
const tokenOf = (link: string | null) => link!.split("/invito/")[1]!;

const base = (over: Partial<Parameters<typeof createOrganizationWithOwner>[1]> = {}) => ({
  name: `ZIntegTest Crea ${tag} ${n}`,
  ownerName: "Prima Titolare",
  ownerEmail: emailOf(),
  invoicingMode: "azienda" as const,
  start: { kind: "trial" as const },
  ...over,
});

async function create(over: Partial<Parameters<typeof createOrganizationWithOwner>[1]> = {}) {
  const input = base(over);
  const result = await createOrganizationWithOwner(admin, input);
  orgIds.push(result.organizationId);
  userEmails.push(input.ownerEmail);
  return { ...result, input };
}

const auditActions = async (organizationId: string) =>
  (await platformDb.platformAuditLog.findMany({ where: { organizationId } })).map((r) => r.action).sort();

beforeAll(async () => {
  vi.stubEnv("APP_URL", "https://app.example.it");
  vi.stubEnv("SMTP_HOST", "");
  await platformDb.user.create({ data: { id: ADMIN_ID, name: "Admin", email: admin.email } });
  await platformDb.platformAdmin.create({ data: { userId: ADMIN_ID, grantedBy: "test" } });
});

beforeEach(async () => {
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'invite:platform-target:create-%' OR "key" = ${`platform:action:${ADMIN_ID}`}`;
});

afterAll(async () => {
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'invite:platform-target:create-%' OR "key" = ${`platform:action:${ADMIN_ID}`}`;
  await platformDb.membership.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.user.deleteMany({ where: { email: { in: userEmails } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.invitation.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await platformDb.platformAdmin.deleteMany({ where: { userId: ADMIN_ID } });
  await platformDb.user.deleteMany({ where: { id: ADMIN_ID } });
  vi.unstubAllEnvs();
  await disconnectDb();
}, 60_000);

describe("creazione di un'azienda con il primo owner", () => {
  it("crea azienda, impostazioni, abbonamento in prova e invito pending da owner; il link torna una volta", async () => {
    const { organizationId, invitation, input } = await create({ name: `ZIntegTest Crea ${tag} Piena` });
    expect(invitation.emailSent).toBe(false);
    expect(invitation.link).toMatch(/^https:\/\/app\.example\.it\/invito\/.{20,}$/);

    const org = await platformDb.organization.findUniqueOrThrow({ where: { id: organizationId }, include: { settings: true, subscription: true } });
    expect(org.settings).toMatchObject({ brandName: input.name, invoicingMode: "azienda", invoiceCurrentYear: new Date().getFullYear() });
    expect(org.subscription).toMatchObject({ status: "trial" });
    expect(org.subscription!.trialEndsAt!.getTime()).toBeGreaterThan(Date.now());

    invalidateEntitlements(organizationId);
    expect((await getEntitlements(organizationId)).writable).toBe(true);

    const inv = await platformDb.invitation.findFirstOrThrow({ where: { organizationId } });
    expect(inv).toMatchObject({ role: "owner", status: "pending", issuedByPlatform: true, invitedById: ADMIN_ID, email: input.ownerEmail });
    expect(JSON.stringify(inv)).not.toContain(tokenOf(invitation.link));

    expect(await auditActions(organizationId)).toEqual(["invitation.issued", "organization.created"]);
    const customer = await platformDb.auditLog.findMany({ where: { organizationId, action: "invitation.sent" } });
    expect(customer).toHaveLength(1);
  });

  it("il primo owner accetta, fa il login ed entra nella sua azienda soltanto", async () => {
    const { organizationId, invitation, input } = await create();
    const token = tokenOf(invitation.link);
    expect(await peekInvitation(token)).toMatchObject({ state: "valid", organizationName: input.name, inviterName: "Il team di Organizzaty", role: "owner" });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: true, email: input.ownerEmail });
    expect((await login({ email: input.ownerEmail, password: PASSWORD })).organizationId).toBe(organizationId);
    const memberships = await platformDb.membership.findMany({ where: { user: { email: input.ownerEmail } } });
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ organizationId, role: "owner" });
  });

  it("un'azienda attiva senza scadenza o con scadenza futura nasce attiva, con i limiti dati", async () => {
    const future = new Date(Date.now() + 30 * 86_400_000);
    const { organizationId } = await create({ start: { kind: "active", periodEndsAt: future }, limits: { users: 3, storageBytes: "unlimited" } });
    const sub = await platformDb.subscription.findUniqueOrThrow({ where: { organizationId } });
    expect(sub).toMatchObject({ status: "active", userLimitOverride: 3, storageLimitBytesOverride: BigInt(-1) });
    expect(sub.currentPeriodEndsAt!.getTime()).toBe(future.getTime());
    const open = await create({ start: { kind: "active", periodEndsAt: null }, invoicingMode: "professionista" });
    expect(await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: open.organizationId } })).toMatchObject({ status: "active", currentPeriodEndsAt: null });
    expect((await platformDb.organizationSettings.findUniqueOrThrow({ where: { organizationId: open.organizationId } })).invoiceCurrentYear).toBeNull();
  });

  it("un periodo gia' scaduto e' rifiutato e non crea niente", async () => {
    const input = base({ start: { kind: "active", periodEndsAt: new Date(Date.now() - 1000) } });
    await expect(createOrganizationWithOwner(admin, input)).rejects.toThrow(/futura/);
    expect(await platformDb.organization.count({ where: { name: input.name } })).toBe(0);
  });

  it("un'email gia' registrata annulla tutta la transazione", async () => {
    const email = emailOf();
    await platformDb.user.create({ data: { name: "Gia' qui", email } });
    userEmails.push(email);
    const input = base({ ownerEmail: email, name: `ZIntegTest Crea ${tag} Doppia` });
    await expect(createOrganizationWithOwner(admin, input)).rejects.toThrow(/gi. un account/);
    expect(await platformDb.organization.count({ where: { name: input.name } })).toBe(0);
    expect(await platformDb.invitation.count({ where: { email } })).toBe(0);
  });

  it("due creazioni insieme con la stessa email: una sola riesce", async () => {
    const email = emailOf();
    userEmails.push(email);
    const names = [`ZIntegTest Crea ${tag} Gara 1`, `ZIntegTest Crea ${tag} Gara 2`];
    const results = await Promise.allSettled(names.map((name) => createOrganizationWithOwner(admin, base({ ownerEmail: email, name }))));
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    expect(ok).toHaveLength(1);
    orgIds.push(ok[0]!.organizationId);
    expect(await platformDb.organization.count({ where: { name: { in: names } } })).toBe(1);
    expect(await platformDb.invitation.count({ where: { email } })).toBe(1);
  });

  it("se chi ha emesso l'invito non e' piu' amministratore, il link non e' piu' valido; torna valido se lo e' di nuovo", async () => {
    const { invitation } = await create();
    const token = tokenOf(invitation.link);
    await platformDb.platformAdmin.delete({ where: { userId: ADMIN_ID } });
    try {
      expect(await peekInvitation(token)).toEqual({ state: "unavailable", reason: "inviter" });
      expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    } finally {
      await platformDb.platformAdmin.create({ data: { userId: ADMIN_ID, grantedBy: "test" } });
    }
    expect(await peekInvitation(token)).toMatchObject({ state: "valid" });
  });

  it("un amministratore disattivato non e' piu' chi puo' invitare", async () => {
    const { invitation } = await create();
    await platformDb.user.update({ where: { id: ADMIN_ID }, data: { isActive: false } });
    try {
      expect(await peekInvitation(tokenOf(invitation.link))).toEqual({ state: "unavailable", reason: "inviter" });
    } finally {
      await platformDb.user.update({ where: { id: ADMIN_ID }, data: { isActive: true } });
    }
  });

  it("il token di un'azienda apre solo il suo invito: un token inventato non apre niente", async () => {
    const a = await create();
    const b = await create();
    expect(tokenOf(a.invitation.link)).not.toBe(tokenOf(b.invitation.link));
    expect(await peekInvitation(`${tokenOf(a.invitation.link)}x`)).toEqual({ state: "invalid" });
    expect(await peekInvitation(tokenOf(b.invitation.link))).toMatchObject({ state: "valid", organizationName: b.input.name });
  });

  it("senza APP_URL non crea niente", async () => {
    vi.stubEnv("APP_URL", "");
    try {
      const input = base({ name: `ZIntegTest Crea ${tag} SenzaUrl` });
      await expect(createOrganizationWithOwner(admin, input)).rejects.toThrow(/APP_URL/);
      expect(await platformDb.organization.count({ where: { name: input.name } })).toBe(0);
    } finally {
      vi.stubEnv("APP_URL", "https://app.example.it");
    }
  });
});
