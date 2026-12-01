import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appBase, disconnectDb, platformDb, transaction } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";

/**
 * Modello dati di B3 (piani, abbonamenti, consumo AI, impostazioni di piattaforma):
 * valori seminati dalla migration, backfill e permessi dei ruoli. Le prove sul ruolo
 * app richiedono `DATABASE_URL_APP`: senza, si saltano.
 */
const hasAppRole = Boolean(process.env.DATABASE_URL_APP?.trim());

afterAll(async () => {
  await disconnectDb();
});

describe("seed e backfill della migration", () => {
  it("tre fasce di prova, provvisorie", async () => {
    const plans = await platformDb.plan.findMany({ orderBy: { sortOrder: "asc" } });
    expect(plans.map((p) => p.key)).toEqual(["start", "team", "business"]);
    expect(plans.every((p) => p.provisional)).toBe(true);
    expect(plans.map((p) => p.storageLimitBytes)).toEqual([BigInt(5368709120), BigInt(10737418240), BigInt(53687091200)]);
    expect(plans.map((p) => p.userLimit)).toEqual([3, 10, null]);
    expect(plans.every((p) => p.allModules && p.priceCents === null)).toBe(true);
  });

  it("ogni azienda esistente ha un abbonamento", async () => {
    const orgs = await platformDb.organization.findMany({ where: { subscription: null }, select: { id: true } });
    // Aziende create dopo la migration da altri test possono non averla: contano quelle del backfill.
    const backfilled = await platformDb.organization.findUnique({
      where: { id: "default-organization" },
      include: { subscription: true },
    });
    expect(backfilled?.subscription).not.toBeNull();
    expect(orgs.find((o) => o.id === "default-organization")).toBeUndefined();
  });

  it("default-organization e' attiva, senza date e senza limiti (override -1)", async () => {
    const sub = await platformDb.subscription.findUniqueOrThrow({
      where: { organizationId: "default-organization" },
      include: { plan: true },
    });
    expect(sub.status).toBe("active");
    expect(sub.source).toBe("manual");
    expect(sub.plan.key).toBe("team");
    expect(sub.trialEndsAt).toBeNull();
    expect(sub.currentPeriodEndsAt).toBeNull();
    expect(sub.storageLimitBytesOverride).toBe(BigInt(-1));
    expect(sub.userLimitOverride).toBe(-1);
  });

  it("PlatformSettings ha la riga platform", async () => {
    const s = await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
    expect(s.trialDays).toBe(14);
    expect(s.lockedDeleteDays).toBe(60);
  });
});

describe.skipIf(!hasAppRole)("permessi di hub_app", () => {
  let orgA = "";
  let orgB = "";
  beforeAll(async () => {
    const plan = await platformDb.plan.findUniqueOrThrow({ where: { key: "start" } });
    const a = await platformDb.organization.create({ data: { name: "ZIntegTest Sub A" } });
    const b = await platformDb.organization.create({ data: { name: "ZIntegTest Sub B" } });
    orgA = a.id;
    orgB = b.id;
    await platformDb.subscription.createMany({
      data: [
        // Attive: la guardia di blocco (B3) deve lasciar arrivare la scrittura al permesso del ruolo.
        { organizationId: orgA, planId: plan.id, status: "active" as const },
        { organizationId: orgB, planId: plan.id, status: "active" as const },
      ],
    });
  });
  afterAll(async () => {
    await platformDb.subscription.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
    await platformDb.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
  });

  it("non puo' scrivere Subscription, Plan e PlatformSettings", async () => {
    await expect(
      appBase.$executeRaw`UPDATE "Subscription" SET "status" = 'active'`,
    ).rejects.toThrow(/permission denied/);
    await expect(appBase.$executeRaw`UPDATE "Plan" SET "name" = 'x'`).rejects.toThrow(/permission denied/);
    await expect(appBase.$executeRaw`DELETE FROM "PlatformSettings"`).rejects.toThrow(/permission denied/);
    await expect(
      withOrganization(orgA, () =>
        transaction((tx) => tx.$executeRaw`UPDATE "Subscription" SET "note" = 'x' WHERE "organizationId" = ${orgA}`),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("legge solo l'abbonamento della propria azienda, e le fasce", async () => {
    const rows = await withOrganization(orgA, () =>
      transaction((tx) => tx.$queryRaw<{ organizationId: string }[]>`SELECT "organizationId" FROM "Subscription"`),
    );
    expect(rows.map((r) => r.organizationId)).toEqual([orgA]);
    const plans = await withOrganization(orgA, () =>
      transaction((tx) => tx.$queryRaw<{ key: string }[]>`SELECT "key" FROM "Plan"`),
    );
    expect(plans).toHaveLength(3);
  });

});
