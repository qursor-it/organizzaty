import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Interruttore d'emergenza della RLS (fase B1): `ALTER ROLE hub_app BYPASSRLS`
 * seguito da `NOBYPASSRLS`, provato sulla STESSA connessione gia' aperta, anche
 * con una prepared statement gia' eseguita (piano in cache). L'esito dice se lo
 * spegnimento d'emergenza vale subito o richiede il riavvio dei processi.
 * Il ruolo torna sempre `NOBYPASSRLS` alla fine, anche se un'asserzione fallisce:
 * gli altri test presuppongono la RLS accesa.
 */
const appUrl = process.env.DATABASE_URL_APP?.trim();
const ownerUrl = process.env.DATABASE_URL?.trim();
const enabled = Boolean(appUrl && ownerUrl);

describe.skipIf(!enabled)("interruttore BYPASSRLS sulla connessione aperta", () => {
  const stamp = Date.now();
  let owner: pg.Client;
  let app: pg.Client;
  let orgA = "";
  let orgB = "";

  /** Righe di Task viste sotto il contesto dell'azienda B; `named` usa una prepared statement con nome (piano in cache). */
  async function countUnderB(named: boolean): Promise<number> {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.organization_id', $1, true)", [orgB]);
      const text = `SELECT count(*)::int AS n FROM "Task" WHERE "code" LIKE $1`;
      const values = [`ZSW-%-${stamp}`];
      const res = await app.query(named ? { name: "zinteg-switch-count", text, values } : { text, values });
      return res.rows[0].n as number;
    } finally {
      await app.query("ROLLBACK");
    }
  }

  beforeAll(async () => {
    owner = new pg.Client({ connectionString: ownerUrl });
    app = new pg.Client({ connectionString: appUrl });
    await owner.connect();
    await app.connect();
    await owner.query("ALTER ROLE hub_app NOBYPASSRLS");
    orgA = (await createTestOrganization({ data: { name: "ZIntegTest Switch A" } })).id;
    orgB = (await createTestOrganization({ data: { name: "ZIntegTest Switch B" } })).id;
    await platformDb.task.create({ data: { organizationId: orgA, code: `ZSW-A-${stamp}`, title: "zinteg switch A" } });
    await platformDb.task.create({ data: { organizationId: orgB, code: `ZSW-B-${stamp}`, title: "zinteg switch B" } });
  });

  afterAll(async () => {
    try {
      // Prima di tutto: la RLS torna accesa, qualunque cosa sia successa.
      await owner?.query("ALTER ROLE hub_app NOBYPASSRLS");
    } finally {
      await platformDb.task.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
      await deleteTestOrganizations({ where: { id: { in: [orgA, orgB] } } });
      await app?.end();
      await owner?.end();
      await platformDb.$disconnect();
    }
  });

  it("la connessione aperta segue ALTER ROLE per le query non preparate; le prepared statement con nome gia' in cache no", async () => {
    const pid = (await app.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;

    // Prima: la prepared statement con nome viene eseguita (piano in cache) con la RLS accesa.
    expect(await countUnderB(true)).toBe(1);
    expect(await countUnderB(true)).toBe(1);
    expect(await countUnderB(false)).toBe(1);

    let plainAfterBypass = -1;
    let namedAfterBypass = -1;
    try {
      await owner.query("ALTER ROLE hub_app BYPASSRLS");
      plainAfterBypass = await countUnderB(false);
      namedAfterBypass = await countUnderB(true);
      expect((await app.query("SELECT pg_backend_pid() AS pid")).rows[0].pid).toBe(pid);
    } finally {
      await owner.query("ALTER ROLE hub_app NOBYPASSRLS");
    }
    const plainRestored = await countUnderB(false);
    const namedRestored = await countUnderB(true);

    console.log(
      `[rls-switch] stessa connessione (pid ${pid}), righe viste sotto B (1 = filtrato, 2 = tutto). ` +
        `Query non preparata: ${plainAfterBypass} dopo BYPASSRLS, ${plainRestored} dopo NOBYPASSRLS. ` +
        `Prepared statement con nome gia' in cache: ${namedAfterBypass} dopo BYPASSRLS, ${namedRestored} dopo NOBYPASSRLS.`,
    );
    // Le query non preparate seguono il cambio subito, in entrambe le direzioni.
    expect(plainAfterBypass).toBe(2);
    expect(plainRestored).toBe(1);
    // La RLS accesa non si perde mai: tornati a NOBYPASSRLS filtra anche la prepared statement.
    expect(namedRestored).toBe(1);
    // La prepared statement gia' in cache puo' restare ancorata al piano filtrato: l'esito e' libero
    // (1 o 2) ed e' voluto, l'asserzione c'e' solo a documentare i due esiti ammessi.
    expect([1, 2]).toContain(namedAfterBypass);
  });

  it("Prisma (adapter pg) su una sola connessione segue il cambio", async () => {
    const single = new PrismaClient({ adapter: new PrismaPg({ connectionString: appUrl, max: 1 }) });
    const read = async () => {
      const [, rows] = await single.$transaction([
        single.$executeRaw`SELECT set_config('app.organization_id', ${orgB}, true)`,
        single.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "Task" WHERE "code" LIKE ${`ZSW-%-${stamp}`}`,
      ]);
      return rows[0].n;
    };
    try {
      expect(await read()).toBe(1);
      await owner.query("ALTER ROLE hub_app BYPASSRLS");
      const after = await read();
      await owner.query("ALTER ROLE hub_app NOBYPASSRLS");
      const restored = await read();
      console.log(`[rls-switch] Prisma, una connessione: ${after} dopo BYPASSRLS, ${restored} dopo NOBYPASSRLS`);
      expect(after).toBe(2);
      expect(restored).toBe(1);
    } finally {
      await owner.query("ALTER ROLE hub_app NOBYPASSRLS");
      await single.$disconnect();
    }
  });

  it("una connessione aperta dopo il cambio lo vede subito", async () => {
    let fresh: pg.Client | undefined;
    try {
      await owner.query("ALTER ROLE hub_app BYPASSRLS");
      fresh = new pg.Client({ connectionString: appUrl });
      await fresh.connect();
      await fresh.query("BEGIN");
      await fresh.query("SELECT set_config('app.organization_id', $1, true)", [orgB]);
      const n = (await fresh.query(`SELECT count(*)::int AS n FROM "Task" WHERE "code" LIKE $1`, [`ZSW-%-${stamp}`])).rows[0].n as number;
      await fresh.query("ROLLBACK");
      expect(n).toBe(2);
    } finally {
      await owner.query("ALTER ROLE hub_app NOBYPASSRLS");
      await fresh?.end();
    }
  });
});
