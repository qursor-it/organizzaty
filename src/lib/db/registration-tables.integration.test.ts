import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RLS_EXEMPT_MODELS, readSchemaModels } from "@/lib/db/rls-models";
import { planTables, TABLE_CLASSES } from "@/modules/exports/export.tables";
import { assertSecretsClassified, SECRET_COLUMNS } from "@/modules/exports/export.rewrite";

/**
 * Tabelle della registrazione aperta (C1): PendingRegistration e LegalAcceptance.
 * Le prove sui privilegi richiedono i ruoli veri (`DATABASE_URL_APP` e `DATABASE_URL_PLATFORM`).
 */
const TABLES = ["PendingRegistration", "LegalAcceptance"] as const;
const hasRoles = Boolean(process.env.DATABASE_URL_APP?.trim() && process.env.DATABASE_URL_PLATFORM?.trim());

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL_APP });
const platform = new pg.Client({ connectionString: process.env.DATABASE_URL_PLATFORM });

beforeAll(async () => {
  await owner.connect();
  if (hasRoles) {
    await app.connect();
    await platform.connect();
  }
});

afterAll(async () => {
  await owner.query(`DELETE FROM "PendingRegistration" WHERE "email" LIKE 'zinteg-reg-%'`);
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

  it.each(TABLES)("%s: hub_platform legge", async (table) => {
    await expect(platform.query(`SELECT 1 FROM "${table}" LIMIT 1`)).resolves.toBeDefined();
  });

  it("PendingRegistration: hub_platform scrive e cancella", async () => {
    await platform.query(
      `INSERT INTO "PendingRegistration" ("id","email","name","organizationName","invoicingMode","tokenHash","expiresAt","termsVersion","privacyVersion","acceptedAt","updatedAt")
       VALUES ('zinteg-reg-ok','zinteg-reg-ok@example.com','A','B','professionista','zinteg-hash-ok',now(),'1','1',now(),now())`,
    );
    await platform.query(`DELETE FROM "PendingRegistration" WHERE "id" = 'zinteg-reg-ok'`);
  });
});

describe("PendingRegistration.email", () => {
  it("il CHECK rifiuta maiuscole e spazi ai bordi", async () => {
    for (const email of ["Zinteg-Reg-Up@example.com", " zinteg-reg-sp@example.com"]) {
      await expect(
        owner.query(
          `INSERT INTO "PendingRegistration" ("id","email","name","organizationName","invoicingMode","tokenHash","expiresAt","termsVersion","privacyVersion","acceptedAt","updatedAt")
           VALUES ($1,$2,'A','B','professionista',$1,now(),'1','1',now(),now())`,
          [`zinteg-reg-${email.length}`, email],
        ),
      ).rejects.toThrow(/PendingRegistration_email_lowercase_check/);
    }
  });
});

describe("PlatformSettings: colonne della registrazione", () => {
  it("i default sono interruttori spenti e tetto 20", async () => {
    // I default delle colonne, non la riga viva: i test del pannello scrivono quella riga.
    const { rows } = await owner.query<{ column_name: string; column_default: string | null }>(
      `SELECT column_name, column_default FROM information_schema.columns
       WHERE table_name = 'PlatformSettings' AND column_name = ANY($1)`,
      [["registrationOpen", "registrationDailyCap", "termsUrl", "termsVersion", "privacyUrl", "privacyVersion"]],
    );
    const defaults = Object.fromEntries(rows.map((r) => [r.column_name, r.column_default]));
    expect(defaults).toEqual({
      registrationOpen: "false",
      registrationDailyCap: "20",
      termsUrl: null,
      termsVersion: null,
      privacyUrl: null,
      privacyVersion: null,
    });
  });
});

describe("Organization.signupSource", () => {
  it("le aziende esistenti hanno 'platform'", async () => {
    const { rows } = await owner.query(`SELECT "signupSource" FROM "Organization" WHERE "id" = 'default-organization'`);
    expect(rows[0].signupSource).toBe("platform");
  });
});

describe("classificazione", () => {
  it("le due tabelle sono esenti da RLS, senza organizationId, con il motivo", () => {
    const models = readSchemaModels();
    for (const t of TABLES) {
      expect(RLS_EXEMPT_MODELS[t], t).toBeTruthy();
      expect(models.find((m) => m.name === t)?.hasOrganizationId, t).toBe(false);
    }
  });

  it("planTables non lancia e le due tabelle sono escluse con il motivo", async () => {
    const plan = await planTables(owner);
    for (const t of TABLES) {
      expect(plan.map((p) => p.table)).not.toContain(t);
      expect(TABLE_CLASSES[t].kind).toBe("excluded");
      expect(TABLE_CLASSES[t].reason).toBeTruthy();
    }
  });

  it("assertSecretsClassified e' verde e il token ha azione null", async () => {
    await expect(assertSecretsClassified(owner)).resolves.toBeUndefined();
    expect(SECRET_COLUMNS.find((s) => s.table === "PendingRegistration" && s.column === "tokenHash")?.action).toBe("null");
  });
});
