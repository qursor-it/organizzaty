import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RLS_EXEMPT_MODELS } from "@/lib/db/rls-models";
import { planTables, TABLE_CLASSES } from "@/modules/exports/export.tables";
import { assertSecretsClassified, SECRET_COLUMNS } from "@/modules/exports/export.rewrite";

/**
 * Tabelle della cancellazione (C2): OrganizationDeletion, AccountErasureToken, PendingStorageOp, PendingUserErasure.
 * Le prove sui privilegi richiedono i ruoli veri (`DATABASE_URL_APP` e `DATABASE_URL_PLATFORM`).
 */
const TABLES = ["OrganizationDeletion", "AccountErasureToken", "PendingStorageOp", "PendingUserErasure"] as const;
const hasRoles = Boolean(process.env.DATABASE_URL_APP?.trim() && process.env.DATABASE_URL_PLATFORM?.trim());

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL_APP });
const platform = new pg.Client({ connectionString: process.env.DATABASE_URL_PLATFORM });

const USER_ID = "zinteg-del-user";
const ORG_ID = "zinteg-del-org";
const ACCEPTANCE_ID = "zinteg-del-acc";

async function cleanup() {
  await owner.query(`DELETE FROM "LegalAcceptance" WHERE "id" = $1`, [ACCEPTANCE_ID]);
  await owner.query(`DELETE FROM "User" WHERE "id" = $1`, [USER_ID]);
  await owner.query(`DELETE FROM "OrganizationDeletion" WHERE "organizationId" = $1`, [ORG_ID]);
  await owner.query(`DELETE FROM "Organization" WHERE "id" = $1`, [ORG_ID]);
}

beforeAll(async () => {
  await owner.connect();
  await cleanup();
  if (hasRoles) {
    await app.connect();
    await platform.connect();
  }
});

afterAll(async () => {
  await cleanup();
  await owner.end();
  if (hasRoles) {
    await app.end();
    await platform.end();
  }
});

describe.skipIf(!hasRoles)("privilegi sui ruoli veri", () => {
  it.each(TABLES)("%s: hub_app non legge ne' scrive", async (table) => {
    await expect(app.query(`SELECT 1 FROM "${table}" LIMIT 1`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`DELETE FROM "${table}"`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`INSERT INTO "${table}" DEFAULT VALUES`)).rejects.toThrow(/permission denied/);
  });

  it.each(TABLES)("%s: hub_platform legge e cancella", async (table) => {
    await expect(platform.query(`SELECT 1 FROM "${table}" LIMIT 1`)).resolves.toBeDefined();
    await expect(platform.query(`DELETE FROM "${table}" WHERE false`)).resolves.toBeDefined();
  });

  it("PendingStorageOp: hub_platform scrive e cancella", async () => {
    await platform.query(`INSERT INTO "PendingStorageOp" ("id","op","key") VALUES ('zinteg-del-op','delete','zinteg-del-key')`);
    await platform.query(`DELETE FROM "PendingStorageOp" WHERE "id" = 'zinteg-del-op'`);
  });
});

describe("LegalAcceptance senza chiave verso User", () => {
  it("cancellare un User non cancella le sue accettazioni", async () => {
    await owner.query(`INSERT INTO "User" ("id","name","email","updatedAt") VALUES ($1,'T',$2,now())`, [
      USER_ID,
      "zinteg-del-user@example.com",
    ]);
    await owner.query(
      `INSERT INTO "LegalAcceptance" ("id","userId","document","version","acceptedAt","source") VALUES ($1,$2,'terms','1',now(),'registration')`,
      [ACCEPTANCE_ID, USER_ID],
    );
    await owner.query(`DELETE FROM "User" WHERE "id" = $1`, [USER_ID]);
    const { rows } = await owner.query(`SELECT 1 FROM "LegalAcceptance" WHERE "id" = $1`, [ACCEPTANCE_ID]);
    expect(rows).toHaveLength(1);
  });
});

describe("PlatformSettings: colonne della cancellazione", () => {
  it("i default sono interruttori spenti, 30 giorni e 120 mesi", async () => {
    // I default delle colonne, non la riga viva: i test del pannello scrivono quella riga.
    const { rows } = await owner.query<{ column_name: string; column_default: string | null }>(
      `SELECT column_name, column_default FROM information_schema.columns
       WHERE table_name = 'PlatformSettings' AND column_name = ANY($1)`,
      [["deletionGraceDays", "deletionRunEnabled", "autoDeleteLocked", "autoDeleteLockedSince", "legalAcceptanceRetentionMonths"]],
    );
    const defaults = Object.fromEntries(rows.map((r) => [r.column_name, r.column_default]));
    expect(defaults).toEqual({
      deletionGraceDays: "30",
      deletionRunEnabled: "false",
      autoDeleteLocked: "false",
      autoDeleteLockedSince: null,
      legalAcceptanceRetentionMonths: "120",
    });
  });
});

describe("OrganizationDeletion", () => {
  const insert = (id: string) =>
    owner.query(
      `INSERT INTO "OrganizationDeletion" ("id","organizationId","origin","requestedAt","scheduledFor","previousStatus","state","updatedAt")
       VALUES ($1,$2,'owner',now(),now(),'active','scheduled',now())`,
      [id, ORG_ID],
    );

  it("organizationId e' unico", async () => {
    await insert("zinteg-del-1");
    await expect(insert("zinteg-del-2")).rejects.toThrow(/duplicate key|unique/i);
  });

  it("non ha chiave verso Organization: l'azienda si cancella e la riga resta", async () => {
    const { rows: fks } = await owner.query(
      `SELECT 1 FROM pg_constraint WHERE conrelid = '"OrganizationDeletion"'::regclass AND contype = 'f'`,
    );
    expect(fks).toHaveLength(0);
    // Nessuna FK nemmeno senza che l'azienda esista: la riga e' stata scritta sopra con un'azienda inesistente.
    await owner.query(`INSERT INTO "Organization" ("id","name","updatedAt") VALUES ($1,'Vuota',now())`, [ORG_ID]);
    await owner.query(`DELETE FROM "Organization" WHERE "id" = $1`, [ORG_ID]);
    const { rows } = await owner.query(`SELECT 1 FROM "OrganizationDeletion" WHERE "organizationId" = $1`, [ORG_ID]);
    expect(rows).toHaveLength(1);
  });
});

describe("classificazione", () => {
  it("le quattro tabelle sono esenti da RLS, escluse dall'esportazione con il motivo", async () => {
    const plan = await planTables(owner);
    for (const t of TABLES) {
      expect(RLS_EXEMPT_MODELS[t], t).toBeTruthy();
      expect(plan.map((p) => p.table)).not.toContain(t);
      expect(TABLE_CLASSES[t].kind).toBe("excluded");
      expect(TABLE_CLASSES[t].reason).toBeTruthy();
    }
  });

  it("tokenHash e' un segreto con azione null, emailHmac no", async () => {
    await expect(assertSecretsClassified(owner)).resolves.toBeUndefined();
    expect(SECRET_COLUMNS.find((s) => s.table === "AccountErasureToken" && s.column === "tokenHash")?.action).toBe("null");
    expect(SECRET_COLUMNS.some((s) => s.table === "LegalAcceptance" && s.column === "emailHmac")).toBe(false);
  });
});
