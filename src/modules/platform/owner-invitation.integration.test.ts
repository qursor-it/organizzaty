import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Gestione dell'invito dell'owner dalla scheda dell'azienda, sul database vero e senza SMTP:
 * rinvio, revoca, nuovo owner per un'azienda senza owner attivo, e 404 senza amministratore.
 */
const authMock = vi.hoisted(() => ({ auth: vi.fn(async () => null) }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: authMock.auth, signOut: vi.fn() }));

import { acceptInvitationWithPassword, peekInvitation } from "@/modules/invitations/invitation.accept";
import { createOrganizationWithOwner } from "./organization-create.service";
import { getOwnerInvitationPanel, inviteAnotherOwner, resendOwnerInvitation, revokeOwnerInvitation } from "./owner-invitation.service";
import {
  inviteAnotherOwnerAction,
  resendOwnerInvitationAction,
  revokeOwnerInvitationAction,
} from "@/app/piattaforma/aziende/[id]/owner-invitation-actions";

const tag = randomUUID().slice(0, 8);
const PASSWORD = "Password123";
const ADMIN_ID = `u-zinteg-ownerinv-${tag}`;
const admin = { id: ADMIN_ID, email: `admin-ownerinv-${tag}@test.local`, name: "Admin" } as unknown as PlatformAdminActor;
const orgIds: string[] = [];
const userEmails: string[] = [];
let n = 0;

const emailOf = () => `ownerinv-${tag}-${n++}@test.local`;
const tokenOf = (link: string | null) => link!.split("/invito/")[1]!;

async function create(ownerEmail = emailOf()) {
  userEmails.push(ownerEmail);
  const result = await createOrganizationWithOwner(admin, {
    name: `ZIntegTest OwnerInv ${tag} ${n++}`,
    ownerName: "Prima Titolare",
    ownerEmail,
    invoicingMode: "azienda",
    start: { kind: "trial" },
  });
  orgIds.push(result.organizationId);
  const invitation = await platformDb.invitation.findFirstOrThrow({ where: { organizationId: result.organizationId } });
  return { organizationId: result.organizationId, token: tokenOf(result.invitation.link), invitationId: invitation.id, ownerEmail };
}

const auditActions = async (organizationId: string) =>
  (await platformDb.platformAuditLog.findMany({ where: { organizationId } })).map((r) => r.action).sort();

const BUCKETS = `invite:platform-target:ownerinv-%`;
const clearBuckets = () =>
  platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE ${BUCKETS} OR "key" = ${`platform:action:${ADMIN_ID}`}`;

beforeAll(async () => {
  vi.stubEnv("APP_URL", "https://app.example.it");
  vi.stubEnv("SMTP_HOST", "");
  await platformDb.user.create({ data: { id: ADMIN_ID, name: "Admin", email: admin.email } });
  await platformDb.platformAdmin.create({ data: { userId: ADMIN_ID, grantedBy: "test" } });
});

beforeEach(async () => {
  authMock.auth.mockReset();
  authMock.auth.mockResolvedValue(null);
  await clearBuckets();
});

afterAll(async () => {
  await clearBuckets();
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

describe("rinvio", () => {
  it("il vecchio token non vale piu', il nuovo si', e resta traccia nel registro", async () => {
    const a = await create();
    const before = await platformDb.invitation.findUniqueOrThrow({ where: { id: a.invitationId } });
    const delivery = await resendOwnerInvitation(admin, a.organizationId, a.invitationId);
    expect(delivery.link).toMatch(/\/invito\//);
    expect(await peekInvitation(a.token)).toEqual({ state: "invalid" });
    expect(await peekInvitation(tokenOf(delivery.link))).toMatchObject({ state: "valid", role: "owner" });
    const after = await platformDb.invitation.findUniqueOrThrow({ where: { id: a.invitationId } });
    expect(after.expiresAt.getTime()).toBeGreaterThanOrEqual(before.expiresAt.getTime());
    expect(after.invitedById).toBe(ADMIN_ID);
    expect(await auditActions(a.organizationId)).toContain("invitation.resent");
    expect(await acceptInvitationWithPassword({ token: tokenOf(delivery.link), password: PASSWORD })).toMatchObject({ ok: true });
  });

  it("un invito scaduto ma ancora pending si rinvia", async () => {
    const a = await create();
    await platformDb.invitation.update({ where: { id: a.invitationId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const panel = await getOwnerInvitationPanel(admin, a.organizationId);
    expect(panel?.invitations[0]).toMatchObject({ id: a.invitationId, expired: true });
    const delivery = await resendOwnerInvitation(admin, a.organizationId, a.invitationId);
    expect(await peekInvitation(tokenOf(delivery.link))).toMatchObject({ state: "valid" });
  });
});

describe("revoca", () => {
  it("il token non vale piu' e l'indirizzo e' di nuovo usabile per una creazione", async () => {
    const a = await create();
    await expect(revokeOwnerInvitation(admin, a.organizationId, a.invitationId, "corto")).rejects.toThrow();
    await revokeOwnerInvitation(admin, a.organizationId, a.invitationId, "Email sbagliata, da rifare");
    expect(await peekInvitation(a.token)).toEqual({ state: "revoked" });
    expect(await auditActions(a.organizationId)).toContain("invitation.revoked");
    await expect(revokeOwnerInvitation(admin, a.organizationId, a.invitationId, "Email sbagliata, da rifare")).rejects.toThrow(/in attesa/);
    const again = await create(a.ownerEmail);
    expect(again.organizationId).not.toBe(a.organizationId);
  });

  it("un invito di un'altra azienda non si tocca con l'id sbagliato", async () => {
    const a = await create();
    const b = await create();
    await expect(revokeOwnerInvitation(admin, b.organizationId, a.invitationId, "Email sbagliata, da rifare")).rejects.toThrow(/non trovato/);
    await expect(resendOwnerInvitation(admin, b.organizationId, a.invitationId)).rejects.toThrow(/non trovato/);
  });
});

describe("nuovo owner", () => {
  it("per un'azienda senza owner revoca i vecchi inviti e il nuovo si accetta", async () => {
    const a = await create();
    const email = emailOf();
    userEmails.push(email);
    const delivery = await inviteAnotherOwner(admin, a.organizationId, { ownerName: "Seconda Titolare", ownerEmail: email.toUpperCase() });
    expect(await peekInvitation(a.token)).toEqual({ state: "revoked" });
    expect(await auditActions(a.organizationId)).toContain("invitation.issued");
    expect(await acceptInvitationWithPassword({ token: tokenOf(delivery.link), password: PASSWORD })).toEqual({ ok: true, email });
    const owner = await platformDb.membership.findFirstOrThrow({ where: { organizationId: a.organizationId, user: { email } } });
    expect(owner.role).toBe("owner");
    expect(await getOwnerInvitationPanel(admin, a.organizationId)).toBeNull();
  });

  it("un vecchio invito interno pendente (anche scaduto) per la stessa email viene revocato, non va in P2002", async () => {
    const a = await create();
    const email = emailOf();
    userEmails.push(email);
    const old = await platformDb.invitation.create({
      data: {
        organizationId: a.organizationId,
        email,
        name: "Vecchio invito",
        role: "member",
        tokenHash: `old-${randomUUID()}`,
        status: "pending",
        expiresAt: new Date(Date.now() - 86_400_000),
        invitedById: ADMIN_ID,
        issuedByPlatform: false,
      },
    });
    const delivery = await inviteAnotherOwner(admin, a.organizationId, { ownerName: "Seconda Titolare", ownerEmail: email });
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("revoked");
    expect(await acceptInvitationWithPassword({ token: tokenOf(delivery.link), password: PASSWORD })).toEqual({ ok: true, email });
  });

  it("se l'azienda ha gia' un owner attivo e' rifiutato", async () => {
    const a = await create();
    expect(await acceptInvitationWithPassword({ token: a.token, password: PASSWORD })).toMatchObject({ ok: true });
    await expect(inviteAnotherOwner(admin, a.organizationId, { ownerName: "Altra", ownerEmail: emailOf() })).rejects.toThrow(/owner attivo/);
  });

  it("un'email gia' registrata e' rifiutata e non revoca niente", async () => {
    const a = await create();
    const b = await create();
    expect(await acceptInvitationWithPassword({ token: b.token, password: PASSWORD })).toMatchObject({ ok: true });
    await expect(inviteAnotherOwner(admin, a.organizationId, { ownerName: "Altra", ownerEmail: b.ownerEmail })).rejects.toThrow(/account/);
    expect(await peekInvitation(a.token)).toMatchObject({ state: "valid" });
  });
});

describe("senza amministratore", () => {
  it("le azioni rispondono 404", async () => {
    const a = await create();
    const form = new FormData();
    form.set("organizationId", a.organizationId);
    form.set("invitationId", a.invitationId);
    form.set("reason", "Email sbagliata, da rifare");
    form.set("ownerName", "X");
    form.set("ownerEmail", emailOf());
    const notFoundLike = expect.objectContaining({ digest: expect.stringContaining("404") });
    await expect(resendOwnerInvitationAction({}, form)).rejects.toEqual(notFoundLike);
    await expect(revokeOwnerInvitationAction({}, form)).rejects.toEqual(notFoundLike);
    await expect(inviteAnotherOwnerAction({}, form)).rejects.toEqual(notFoundLike);
    expect(await peekInvitation(a.token)).toMatchObject({ state: "valid" });
  });
});
