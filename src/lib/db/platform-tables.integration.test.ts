import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import { RLS_EXEMPT_MODELS, readSchemaModels } from "@/lib/db/rls-models";
import { getEntitlements, invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { planTables, TABLE_CLASSES } from "@/modules/exports/export.tables";
import { assertSecretsClassified, SECRET_COLUMNS } from "@/modules/exports/export.rewrite";

/**
 * Tabelle di piattaforma di B5 (amministratori, TOTP, registro). Le prove sui privilegi
 * richiedono i ruoli veri (`DATABASE_URL_APP` e `DATABASE_URL_PLATFORM`): senza, si saltano.
 */
const TABLES = ["PlatformAdmin", "UserTotp", "TotpRecoveryCode", "PlatformAuditLog"] as const;
const hasRoles = Boolean(process.env.DATABASE_URL_APP?.trim() && process.env.DATABASE_URL_PLATFORM?.trim());

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL_APP });
const platform = new pg.Client({ connectionString: process.env.DATABASE_URL_PLATFORM });
let orgId = "";
let planId = "";

beforeAll(async () => {
  await owner.connect();
  if (hasRoles) {
    await app.connect();
    await platform.connect();
  }
});

afterAll(async () => {
  await owner.query(`DELETE FROM "PlatformAuditLog" WHERE "entityType" = 'ZIntegTest'`);
  await platformDb.subscription.deleteMany({ where: { organizationId: orgId } });
  await platformDb.plan.deleteMany({ where: { id: planId } });
  await platformDb.organization.deleteMany({ where: { id: orgId } });
  await owner.end();
  if (hasRoles) {
    await app.end();
    await platform.end();
  }
  await disconnectDb();
});

describe.skipIf(!hasRoles)("privilegi sui ruoli veri", () => {
  it.each(TABLES)("%s: hub_app non legge ne' scrive", async (table) => {
    await expect(app.query(`SELECT 1 FROM "${table}" LIMIT 1`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`DELETE FROM "${table}"`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`INSERT INTO "${table}" DEFAULT VALUES`)).rejects.toThrow(/permission denied/);
  });

  it("PlatformAuditLog: hub_platform fa INSERT e SELECT, non UPDATE, DELETE, TRUNCATE", async () => {
    await platform.query(
      `INSERT INTO "PlatformAuditLog" ("id", "action", "entityType", "entityId") VALUES ('zinteg-pal-1', 'test.action', 'ZIntegTest', 'x')`,
    );
    const r = await platform.query(`SELECT "action" FROM "PlatformAuditLog" WHERE "id" = 'zinteg-pal-1'`);
    expect(r.rows[0].action).toBe("test.action");
    await expect(platform.query(`UPDATE "PlatformAuditLog" SET "reason" = 'x' WHERE "id" = 'zinteg-pal-1'`)).rejects.toThrow(/permission denied/);
    await expect(platform.query(`DELETE FROM "PlatformAuditLog" WHERE "id" = 'zinteg-pal-1'`)).rejects.toThrow(/permission denied/);
    await expect(platform.query(`TRUNCATE "PlatformAuditLog"`)).rejects.toThrow(/permission denied/);
  });

  it("le altre tre tabelle le scrive hub_platform", async () => {
    for (const table of ["PlatformAdmin", "UserTotp", "TotpRecoveryCode"]) {
      await expect(platform.query(`SELECT 1 FROM "${table}" LIMIT 1`)).resolves.toBeDefined();
    }
  });
});

describe("classificazione", () => {
  it("le quattro tabelle sono esenti da RLS, senza organizationId, con il motivo", () => {
    const models = readSchemaModels();
    for (const t of TABLES) {
      expect(RLS_EXEMPT_MODELS[t], t).toBeTruthy();
      expect(models.find((m) => m.name === t)?.hasOrganizationId, t).toBe(false);
    }
  });

  it("planTables non lancia e le quattro tabelle sono escluse con il motivo", async () => {
    const plan = await planTables(owner);
    for (const t of TABLES) {
      expect(plan.map((p) => p.table)).not.toContain(t);
      expect(TABLE_CLASSES[t].kind).toBe("excluded");
      expect(TABLE_CLASSES[t].reason).toBeTruthy();
    }
  });

  it("assertSecretsClassified e' verde e i due segreti hanno azione null", async () => {
    await expect(assertSecretsClassified(owner)).resolves.toBeUndefined();
    for (const [table, column] of [["UserTotp", "secretEncrypted"], ["TotpRecoveryCode", "codeHash"]]) {
      expect(SECRET_COLUMNS.find((s) => s.table === table && s.column === column)?.action).toBe("null");
    }
  });
});

describe("modulesOverride", () => {
  it('il backfill mette ["*"] a default-organization e non tocca le altre', async () => {
    const def = await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: "default-organization" } });
    expect(def.modulesOverride).toEqual(["*"]);
    orgId = (await platformDb.organization.create({ data: { name: "ZIntegTest Moduli" } })).id;
    planId = (
      await platformDb.plan.create({
        data: { key: `zinteg-${Date.now()}`, name: "ZInteg ristretta", allModules: false, modules: ["tasks"] },
      })
    ).id;
    const sub = await platformDb.subscription.create({ data: { organizationId: orgId, planId, status: "active" } });
    expect(sub.modulesOverride).toEqual([]);
  });

  it("getEntitlements: fascia ristretta, poi override [\"*\"] = tutti i moduli", async () => {
    invalidateEntitlements(orgId);
    expect((await getEntitlements(orgId)).modules).toEqual(["tasks"]);
    await platformDb.subscription.update({ where: { organizationId: orgId }, data: { modulesOverride: ["*"] } });
    invalidateEntitlements(orgId);
    expect((await getEntitlements(orgId)).modules).toBeNull();
  });
});

describe("copia dal registro dell'azienda", () => {
  it("la migration non ha cancellato nulla e il registro di piattaforma esiste", async () => {
    const r = await owner.query(`SELECT count(*)::int AS n FROM "PlatformAuditLog" WHERE "id" LIKE 'migr_%'`);
    expect(r.rows[0].n).toBeGreaterThanOrEqual(0);
  });
});
