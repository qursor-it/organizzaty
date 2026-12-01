import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appBase, disconnectDb, platformDb, transaction } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { hashToken } from "@/lib/auth/token-hash";
import { TABLE_CLASSES } from "@/modules/exports/export.tables";
import { SECRET_COLUMNS } from "@/modules/exports/export.rewrite";

/**
 * Modello dati di B4 (inviti e recupero password). Le prove sui ruoli veri
 * richiedono `DATABASE_URL_APP`: senza, si saltano.
 */
const hasAppRole = Boolean(process.env.DATABASE_URL_APP?.trim());
const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);

let orgA = "";
let orgB = "";
let userId = "";

beforeAll(async () => {
  orgA = (await platformDb.organization.create({ data: { name: "ZIntegTest Inv A" } })).id;
  orgB = (await platformDb.organization.create({ data: { name: "ZIntegTest Inv B" } })).id;
  // Attive: la guardia di blocco (B3) deve lasciar arrivare la scrittura alla RLS.
  const plan = await platformDb.plan.findUniqueOrThrow({ where: { key: "start" } });
  await platformDb.subscription.createMany({
    data: [orgA, orgB].map((organizationId) => ({ organizationId, planId: plan.id, status: "active" as const })),
  });
  userId = (await platformDb.user.create({ data: { name: "ZInteg Reset", email: `zinteg-reset-${Date.now()}@example.test` } })).id;
  await platformDb.invitation.createMany({
    data: [
      { organizationId: orgA, email: "a@example.test", name: "A", tokenHash: hashToken("token-a"), expiresAt, invitedById: userId },
      { organizationId: orgB, email: "b@example.test", name: "B", tokenHash: hashToken("token-b"), expiresAt, invitedById: userId },
    ],
  });
});

afterAll(async () => {
  await platformDb.invitation.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
  await platformDb.user.deleteMany({ where: { id: userId } });
  await platformDb.subscription.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
  await platformDb.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
  await disconnectDb();
});

describe("Invitation", () => {
  it("ha i valori di default attesi", async () => {
    const inv = await platformDb.invitation.findFirstOrThrow({ where: { organizationId: orgA } });
    expect(inv.status).toBe("pending");
    expect(inv.role).toBe("member");
    expect(inv.moduleAccess).toEqual([]);
    expect(inv.emailSentAt).toBeNull();
  });

  it("tokenHash e' unico", async () => {
    await expect(
      platformDb.invitation.create({
        data: { organizationId: orgB, email: "c@example.test", name: "C", tokenHash: hashToken("token-a"), expiresAt, invitedById: userId },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("e' esclusa dall'esportazione e il suo tokenHash e' un segreto", () => {
    expect(TABLE_CLASSES.Invitation?.kind).toBe("excluded");
    expect(TABLE_CLASSES.Invitation?.reason).toBeTruthy();
    expect(TABLE_CLASSES.PasswordResetToken?.kind).toBe("excluded");
    for (const table of ["Invitation", "PasswordResetToken"]) {
      expect(SECRET_COLUMNS).toContainEqual({ table, column: "tokenHash", action: "null" });
    }
  });
});

describe("PasswordResetToken", () => {
  it("la FK su User cancella a cascata", async () => {
    const u = await platformDb.user.create({ data: { name: "ZInteg Cascade", email: `zinteg-cascade-${Date.now()}@example.test` } });
    await platformDb.passwordResetToken.create({ data: { userId: u.id, tokenHash: hashToken("reset-cascade"), expiresAt } });
    await platformDb.user.delete({ where: { id: u.id } });
    expect(await platformDb.passwordResetToken.count({ where: { userId: u.id } })).toBe(0);
  });

  it("passwordChangedAt parte nulla", async () => {
    const u = await platformDb.user.findUniqueOrThrow({ where: { id: userId } });
    expect(u.passwordChangedAt).toBeNull();
  });
});

describe.skipIf(!hasAppRole)("permessi di hub_app", () => {
  it("Invitation: ogni azienda vede solo i propri inviti (RLS)", async () => {
    const rows = await withOrganization(orgA, () =>
      transaction((tx) => tx.$queryRaw<{ organizationId: string }[]>`SELECT "organizationId" FROM "Invitation"`),
    );
    expect(rows.map((r) => r.organizationId)).toEqual([orgA]);
    const updated = await withOrganization(orgA, () =>
      transaction((tx) => tx.$executeRaw`UPDATE "Invitation" SET "status" = 'revoked'`),
    );
    expect(updated).toBe(1);
    const b = await platformDb.invitation.findFirstOrThrow({ where: { organizationId: orgB } });
    expect(b.status).toBe("pending");
  });

  it("PasswordResetToken: hub_app non puo' ne' leggere ne' scrivere, hub_platform si'", async () => {
    await expect(appBase.$queryRaw`SELECT 1 FROM "PasswordResetToken"`).rejects.toThrow(/permission denied/);
    await expect(
      appBase.$executeRaw`INSERT INTO "PasswordResetToken" ("id", "userId", "tokenHash", "expiresAt") VALUES ('x', ${userId}, 'x', now())`,
    ).rejects.toThrow(/permission denied/);
    const t = await platformDb.passwordResetToken.create({ data: { userId, tokenHash: hashToken("reset-ok"), expiresAt } });
    expect(await platformDb.passwordResetToken.count({ where: { id: t.id } })).toBe(1);
    await platformDb.passwordResetToken.delete({ where: { id: t.id } });
  });
});
