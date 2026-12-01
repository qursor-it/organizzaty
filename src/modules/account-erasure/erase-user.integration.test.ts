import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import { findActiveMember } from "@/lib/auth/member";
import { isStaleAfterPasswordChange } from "@/lib/auth/password-change";
import { isEmailRegistered } from "@/lib/platform/email-registered";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { eraseUser } from "./erase-user";
import { legalProofHmac, pruneLegalAcceptances } from "./legal-proof";

/** Cancellazione dei dati di un utente sul database vero: aziende e utenti creati dal test, ripuliti alla fine. */
const tag = randomUUID().slice(0, 8);
const OLD_KEY = process.env.EMAIL_ENCRYPTION_KEY;
const NOW = new Date("2026-10-20T10:00:00Z");
let orgA = "";
let orgB = "";
const userIds: string[] = [];
const uid = (n: string) => {
  const id = `zinteg-eu-${tag}-${n}`;
  userIds.push(id);
  return id;
};
const emailOf = (id: string) => `${id}@example.com`.toLowerCase();

beforeAll(async () => {
  process.env.EMAIL_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  orgA = (await createTestOrganization({ data: { name: `ZIntegTest EU A ${tag}` } })).id;
  orgB = (await createTestOrganization({ data: { name: `ZIntegTest EU B ${tag}` } })).id;
});

afterEach(async () => {
  await platformDb.invitation.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await platformDb.legalAcceptance.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: `zinteg-eu-${tag}` } } });
  userIds.length = 0;
});

afterAll(async () => {
  await deleteTestOrganizations({ where: { id: { in: [orgA, orgB] } } });
  if (OLD_KEY === undefined) delete process.env.EMAIL_ENCRYPTION_KEY;
  else process.env.EMAIL_ENCRYPTION_KEY = OLD_KEY;
  await disconnectDb();
});

async function makeUser(n: string, orgs: string[] = []) {
  const id = uid(n);
  await platformDb.user.create({
    data: {
      id,
      name: `Mario ${n}`,
      email: emailOf(id),
      passwordHash: "x",
      lastLoginAt: NOW,
      profile: { create: { firstName: "Mario", signatureStorageKey: `org/${orgs[0] ?? "x"}/firma-${id}.png` } },
    },
  });
  await platformDb.userTotp.create({ data: { userId: id, secretEncrypted: "s" } });
  for (const organizationId of orgs) await platformDb.membership.create({ data: { userId: id, organizationId } });
  await platformDb.legalAcceptance.create({ data: { userId: id, document: "terms", version: "1", acceptedAt: NOW, source: "registration" } });
  return id;
}

describe("eraseUser", () => {
  it("tombstone: anonimizza, chiude le sessioni, libera l'email e tiene la prova", async () => {
    const id = await makeUser("t", [orgA]);
    const email = emailOf(id);
    await platformDb.invitation.create({
      data: { organizationId: orgA, email, name: "Mario", tokenHash: `h-${id}`, expiresAt: NOW, invitedById: "x", status: "accepted", acceptedUserId: id },
    });
    await platformDb.passwordResetToken.create({ data: { userId: id, tokenHash: `pr-${id}`, expiresAt: NOW } });
    await platformDb.accountErasureToken.create({ data: { userId: id, tokenHash: `ae-${id}`, expiresAt: NOW } });
    await platformDb.totpRecoveryCode.create({ data: { userId: id, codeHash: `rc-${id}` } });
    await platformDb.membership.deleteMany({ where: { userId: id } });
    const res = await platformDb.$transaction((tx) => eraseUser(tx, id, "tombstone", { leavingOrganizationId: orgA, now: NOW }));
    expect(res).toEqual({ erased: true, storageKeys: [`org/${orgA}/firma-${id}.png`] });

    const u = await platformDb.user.findUniqueOrThrow({ where: { id } });
    expect(u).toMatchObject({ name: "Ex membro", email: `ex-${id}@invalid`, passwordHash: null, isActive: false, lastLoginAt: null, erasedFromOrganizationId: orgA });
    expect(u.deletedAt).toEqual(NOW);
    expect(u.erasedAt).toEqual(NOW);
    expect(u.passwordChangedAt).toEqual(NOW);
    expect(JSON.stringify(u)).not.toContain("Mario");
    expect(await platformDb.userProfile.count({ where: { userId: id } })).toBe(0);
    expect(await platformDb.userTotp.count({ where: { userId: id } })).toBe(0);
    expect(await platformDb.passwordResetToken.count({ where: { userId: id } })).toBe(0);
    expect(await platformDb.accountErasureToken.count({ where: { userId: id } })).toBe(0);
    expect(await platformDb.totpRecoveryCode.count({ where: { userId: id } })).toBe(0);
    expect(await findActiveMember(platformDb, id)).toBeNull();
    expect(isStaleAfterPasswordChange(u.passwordChangedAt, NOW.getTime() - 1)).toBe(true);
    expect(await isEmailRegistered(email)).toBe(false);
    const inv = await platformDb.invitation.findFirstOrThrow({ where: { acceptedUserId: id } });
    expect(inv).toMatchObject({ email: `ex-${id}@invalid`, name: "Ex membro" });

    const la = await platformDb.legalAcceptance.findFirstOrThrow({ where: { userId: id } });
    expect(la.emailHmac).toBe(legalProofHmac(email).hmac);
    expect(la.emailHmacKeyVersion).toBe(1);
    expect(la.detachedAt).toEqual(NOW);
    expect(la.retainUntil).toEqual(new Date("2036-10-20T10:00:00Z"));
    expect(JSON.stringify(la)).not.toContain(email);

    const ev = await platformDb.pendingStorageOp.findFirstOrThrow({ where: { key: { contains: `user-tombstone-${id}` } } });
    expect(ev.op).toBe("put");
    expect(ev.body).toEqual({ kind: "user", id, at: NOW.toISOString(), mode: "tombstone", organizationId: orgA });
    expect(JSON.stringify(ev)).not.toContain("@");
  });

  it("hard dopo un tombstone: la prova non cambia", async () => {
    const id = await makeUser("th", [orgA]);
    await platformDb.membership.deleteMany({ where: { userId: id } });
    await platformDb.$transaction((tx) => eraseUser(tx, id, "tombstone", { leavingOrganizationId: orgA, now: NOW }));
    const before = await platformDb.legalAcceptance.findFirstOrThrow({ where: { userId: id } });
    await platformDb.$transaction((tx) => eraseUser(tx, id, "hard", { now: new Date("2027-01-01T00:00:00Z") }));
    expect(await platformDb.user.count({ where: { id } })).toBe(0);
    const after = await platformDb.legalAcceptance.findFirstOrThrow({ where: { userId: id } });
    expect(after.emailHmac).toBe(before.emailHmac);
    expect(after.retainUntil).toEqual(before.retainUntil);
  });

  it("hard: toglie utente, profilo e TOTP, le prove restano", async () => {
    const id = await makeUser("h");
    const res = await platformDb.$transaction((tx) => eraseUser(tx, id, "hard", { now: NOW }));
    expect(res.erased).toBe(true);
    expect(await platformDb.user.count({ where: { id } })).toBe(0);
    expect(await platformDb.userProfile.count({ where: { userId: id } })).toBe(0);
    expect(await platformDb.userTotp.count({ where: { userId: id } })).toBe(0);
    const la = await platformDb.legalAcceptance.findFirstOrThrow({ where: { userId: id } });
    expect(la.emailHmac).toBe(legalProofHmac(emailOf(id)).hmac);
    await pruneLegalAcceptances(NOW);
    expect(await platformDb.legalAcceptance.count({ where: { userId: id } })).toBe(1);
  });

  it("rifiuta un amministratore di piattaforma e un utente sconosciuto", async () => {
    const id = await makeUser("pa");
    await platformDb.platformAdmin.create({ data: { userId: id, grantedBy: "test" } });
    const res = await platformDb.$transaction((tx) => eraseUser(tx, id, "hard", { now: NOW }));
    expect(res).toEqual({ erased: false, reason: "platform_admin", storageKeys: [] });
    expect(await platformDb.user.count({ where: { id } })).toBe(1);
    await platformDb.platformAdmin.delete({ where: { userId: id } });
    const none = await platformDb.$transaction((tx) => eraseUser(tx, "zinteg-eu-nessuno", "hard", { now: NOW }));
    expect(none.reason).toBe("not_found");
  });

  it("con una seconda membership non tocca nulla (uscita, motore e cancellazione dell'account)", async () => {
    for (const [mode, leaving] of [["tombstone", orgA], ["hard", orgA], ["hard", undefined]] as const) {
      const id = await makeUser(`m-${mode}-${leaving ? "l" : "n"}`, [orgA, orgB]);
      if (leaving) await platformDb.membership.deleteMany({ where: { userId: id, organizationId: leaving } });
      const res = await platformDb.$transaction((tx) => eraseUser(tx, id, mode, { leavingOrganizationId: leaving, now: NOW }));
      expect(res).toEqual({ erased: false, reason: "other_membership", storageKeys: [] });
      expect(await platformDb.userProfile.count({ where: { userId: id } })).toBe(1);
      expect(await platformDb.userTotp.count({ where: { userId: id } })).toBe(1);
      expect((await platformDb.legalAcceptance.findFirstOrThrow({ where: { userId: id } })).detachedAt).toBeNull();
    }
  });

  it("hard con la membership dell'azienda lasciata ancora presente: cancella (strada del motore)", async () => {
    const id = await makeUser("e1", [orgA]);
    const res = await platformDb.$transaction((tx) => eraseUser(tx, id, "hard", { leavingOrganizationId: orgA, now: NOW }));
    expect(res.erased).toBe(true);
    expect(await platformDb.user.count({ where: { id } })).toBe(0);
    expect(await platformDb.membership.count({ where: { userId: id } })).toBe(0);
  });

  it("membership in A e in B entrambe presenti, lascia A: rifiuta e non tocca nulla", async () => {
    const id = await makeUser("e2", [orgA, orgB]);
    const res = await platformDb.$transaction((tx) => eraseUser(tx, id, "hard", { leavingOrganizationId: orgA, now: NOW }));
    expect(res).toEqual({ erased: false, reason: "other_membership", storageKeys: [] });
    expect(await platformDb.membership.count({ where: { userId: id } })).toBe(2);
    expect(await platformDb.userProfile.count({ where: { userId: id } })).toBe(1);
    expect(await platformDb.userTotp.count({ where: { userId: id } })).toBe(1);
  });

  it("tombstone con la membership dell'azienda lasciata ancora presente: errore e niente cambia", async () => {
    const id = await makeUser("e3", [orgA]);
    await expect(
      platformDb.$transaction((tx) => eraseUser(tx, id, "tombstone", { leavingOrganizationId: orgA, now: NOW })),
    ).rejects.toThrow(/membership/);
    expect(await platformDb.user.findUniqueOrThrow({ where: { id } })).toMatchObject({ isActive: true, deletedAt: null });
    expect((await platformDb.legalAcceptance.findFirstOrThrow({ where: { userId: id } })).detachedAt).toBeNull();
  });
});
