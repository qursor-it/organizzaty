import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * ImportJob (C3): isolamento per azienda con il ruolo vero, indice unico
 * parziale e default dell'interruttore di piattaforma.
 */
const hasRoles = Boolean(process.env.DATABASE_URL_APP?.trim());
const A = "zinteg-imp-a";
const B = "zinteg-imp-b";

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL_APP });

async function asOrg(org: string, sql: string, params: unknown[] = []) {
  await app.query("BEGIN");
  try {
    await app.query(`SELECT set_config('app.organization_id', $1, true)`, [org]);
    return await app.query(sql, params);
  } finally {
    await app.query("ROLLBACK");
  }
}

beforeAll(async () => {
  await owner.connect();
  if (hasRoles) await app.connect();
  for (const id of [A, B]) {
    await owner.query(`INSERT INTO "Organization" ("id","name","updatedAt") VALUES ($1,'ZInteg Import',now()) ON CONFLICT DO NOTHING`, [id]);
  }
  await owner.query(`INSERT INTO "ImportJob" ("id","organizationId","requestedById") VALUES ('zinteg-imp-job-b',$1,'u')`, [B]);
});

afterAll(async () => {
  await owner.query(`DELETE FROM "ImportJob" WHERE "organizationId" IN ($1,$2)`, [A, B]);
  await owner.query(`DELETE FROM "Organization" WHERE "id" IN ($1,$2)`, [A, B]);
  await owner.end();
  if (hasRoles) await app.end();
});

describe.skipIf(!hasRoles)("ImportJob: isolamento con hub_app", () => {
  it("l'azienda A non legge ne' scrive il job di B", async () => {
    const read = await asOrg(A, `SELECT 1 FROM "ImportJob" WHERE "id" = 'zinteg-imp-job-b'`);
    expect(read.rowCount).toBe(0);
    const upd = await asOrg(A, `UPDATE "ImportJob" SET "phase" = 'x' WHERE "id" = 'zinteg-imp-job-b'`);
    expect(upd.rowCount).toBe(0);
    await expect(
      asOrg(A, `INSERT INTO "ImportJob" ("id","organizationId","requestedById") VALUES ('zinteg-imp-x',$1,'u')`, [B]),
    ).rejects.toThrow(/row-level security/);
  });

  it("l'azienda B legge il proprio job", async () => {
    const read = await asOrg(B, `SELECT 1 FROM "ImportJob" WHERE "id" = 'zinteg-imp-job-b'`);
    expect(read.rowCount).toBe(1);
  });
});

describe("ImportJob: indice unico parziale", () => {
  it("un secondo job attivo per la stessa azienda viola l'indice, uno chiuso no", async () => {
    await owner.query(`INSERT INTO "ImportJob" ("id","organizationId","requestedById","status") VALUES ('zinteg-imp-a1',$1,'u','done')`, [A]);
    await owner.query(`INSERT INTO "ImportJob" ("id","organizationId","requestedById") VALUES ('zinteg-imp-a2',$1,'u')`, [A]);
    await expect(
      owner.query(`INSERT INTO "ImportJob" ("id","organizationId","requestedById","status") VALUES ('zinteg-imp-a3',$1,'u','queued')`, [A]),
    ).rejects.toThrow(/ImportJob_active_per_organization/);
  });
});

describe("PlatformSettings.importEnabled", () => {
  it("il default e' falso", async () => {
    const r = await owner.query(
      `SELECT column_default FROM information_schema.columns WHERE table_name = 'PlatformSettings' AND column_name = 'importEnabled'`,
    );
    expect(r.rows[0].column_default).toBe("false");
  });
});
