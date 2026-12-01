import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { foreignKeys, planTables, publicTables, TABLE_CLASSES } from "./export.tables";

/** Schema vero di `hub-verify-pg`, letto col proprietario (`DATABASE_URL`). */
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL mancante: il test legge il catalogo vero");
  await client.connect();
});
afterAll(async () => {
  await client.end();
});

describe("planTables", () => {
  it("elenca le tabelle d'azienda dal catalogo e non a mano", async () => {
    const plan = await planTables(client);
    const org = plan.filter((p) => p.kind === "organization").map((p) => p.table).sort();
    expect(org).toEqual([...ORGANIZATION_MODELS].filter((m) => !["ExportJob", "ImportJob", "CollabDoc", "Subscription", "Invitation", "SupportAccessGrant"].includes(m)).sort());
    expect(plan.filter((p) => p.kind === "global").map((p) => p.table).sort()).toEqual([
      "Organization",
      "User",
      "UserProfile",
    ]);
    expect(plan.map((p) => p.table)).not.toContain("_prisma_migrations");
    expect(plan.map((p) => p.table)).not.toContain("ExportJob");
    expect(plan.map((p) => p.table)).not.toContain("CollabDoc");
    for (const t of ["Plan", "Subscription", "PlatformSettings", "Invitation", "PasswordResetToken"]) expect(plan.map((p) => p.table)).not.toContain(t);
  });

  it("ogni tabella di public e' classificata e le escluse hanno un motivo", async () => {
    const tables = await publicTables(client);
    expect(tables.filter((t) => !(t in TABLE_CLASSES))).toEqual([]);
    expect(Object.keys(TABLE_CLASSES).filter((t) => !tables.includes(t))).toEqual([]);
    for (const [t, c] of Object.entries(TABLE_CLASSES)) if (c.kind === "excluded") expect(c.reason, t).toBeTruthy();
    expect(
      Object.entries(TABLE_CLASSES)
        .filter(([, c]) => c.kind === "excluded")
        .map(([t]) => t)
        .sort(),
    ).toEqual(["AccountErasureToken", "CollabDoc", "ExportJob", "ImportJob", "Invitation", "LegalAcceptance", "OrganizationDeletion", "PasswordResetToken", "PendingRegistration", "PendingStorageOp", "PendingUserErasure", "Plan", "PlatformAdmin", "PlatformAuditLog", "PlatformSettings", "RateLimitBucket", "Subscription", "SupportAccessGrant", "TotpRecoveryCode", "UserTotp", "_prisma_migrations"]);
  });

  it("una tabella nuova senza classificazione fa fallire planTables", async () => {
    await client.query(`CREATE TABLE "ZzNuova" (id text primary key)`);
    try {
      await expect(planTables(client)).rejects.toThrow(/ZzNuova/);
    } finally {
      await client.query(`DROP TABLE IF EXISTS "ZzNuova"`);
    }
  });

  it("rispetta l'ordine delle chiavi esterne", async () => {
    const order = (await planTables(client)).map((p) => p.table);
    const pos = new Map(order.map((t, i) => [t, i]));
    for (const { child, parent } of await foreignKeys(client)) {
      if (!pos.has(child) || child === parent) continue;
      expect(pos.get(parent), `${parent} prima di ${child}`).toBeLessThan(pos.get(child)!);
    }
  });
});
