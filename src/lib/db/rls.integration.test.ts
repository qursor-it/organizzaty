import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { appBase, batch, disconnectDb, platformDb, prisma, transaction } from "@/lib/db";
import { MissingOrganizationError, withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * RLS di Postgres (fase B1). Le prove sul ruolo app richiedono
 * `DATABASE_URL_APP` del ruolo `hub_app`: senza, si saltano.
 */
const hasAppRole = Boolean(process.env.DATABASE_URL_APP?.trim());

afterAll(async () => {
  await disconnectDb();
});

describe.skipIf(!hasAppRole)("due client: ruolo app e ruolo piattaforma", () => {
  it("transaction() gira sul ruolo app", async () => {
    const org = await createTestOrganization({ data: { name: "ZIntegTest Rls" } });
    try {
      const rows = await withOrganization(org.id, () =>
        transaction((tx) => tx.$queryRaw<{ current_user: string }[]>`SELECT current_user`),
      );
      expect(rows[0].current_user).toBe("hub_app");
    } finally {
      await deleteTestOrganization({ where: { id: org.id } });
    }
  });

  it("batch() gira sul ruolo app", async () => {
    const org = await createTestOrganization({ data: { name: "ZIntegTest Rls" } });
    try {
      const [rows] = await withOrganization(org.id, () =>
        batch<[{ current_user: string }[]]>([prisma.$queryRaw<{ current_user: string }[]>`SELECT current_user`]),
      );
      expect(rows[0].current_user).toBe("hub_app");
    } finally {
      await deleteTestOrganization({ where: { id: org.id } });
    }
  });

  it("platformDb gira sul ruolo piattaforma", async () => {
    const rows = await platformDb.$queryRaw<{ current_user: string }[]>`SELECT current_user`;
    expect(rows[0].current_user).toBe("hub_platform");
  });
});

/** Cio' che l'app vede in `app.organization_id` (stringa vuota o NULL se non impostato). */
const SETTING = "SELECT current_setting('app.organization_id', true) AS v";

describe.skipIf(!hasAppRole)("app.organization_id su ogni operazione", () => {
  // Il SQL grezzo che scrive passa dalla guardia di blocco (B3): serve un'azienda vera, con il suo abbonamento.
  let rawOrg = "";
  beforeAll(async () => {
    rawOrg = (await createTestOrganization({ data: { name: "ZIntegTest Rls Raw" } })).id;
  });
  afterAll(async () => {
    await deleteTestOrganization({ where: { id: rawOrg } });
  });

  it("(a) il SQL grezzo vede l'azienda del contesto", async () => {
    const rows = await withOrganization("org-a", () => prisma.$queryRaw<{ v: string }[]>`SELECT current_setting('app.organization_id', true) AS v`);
    expect(rows[0].v).toBe("org-a");
  });

  it("(a) vale anche per $executeRaw, $queryRawUnsafe e $executeRawUnsafe", async () => {
    await withOrganization(rawOrg, async () => {
      await expect(prisma.$executeRaw`SELECT 1`).resolves.toBe(1);
      const rows = await prisma.$queryRawUnsafe<{ v: string }[]>(SETTING);
      expect(rows[0].v).toBe(rawOrg);
      await expect(prisma.$executeRawUnsafe(SETTING)).resolves.toBe(1);
    });
  });

  it("(a) dentro transaction() il SQL grezzo resta sulla connessione della transazione", async () => {
    const rows = await withOrganization(rawOrg, () => transaction((tx) => tx.$queryRaw<{ v: string }[]>`SELECT current_setting('app.organization_id', true) AS v`));
    expect(rows[0].v).toBe(rawOrg);
  });

  it("(b) una operazione su un modello d'azienda imposta l'azienda sulla sessione (default della colonna)", async () => {
    const org = await createTestOrganization({ data: { name: "ZIntegTest Rls B" } });
    try {
      // Nessun organizationId nei dati: lo mette hub_current_organization_id() leggendo la sessione.
      const tag = await withOrganization(org.id, () => prisma.tag.create({ data: { name: "zinteg-rls-b" } }));
      expect(tag.organizationId).toBe(org.id);
      // Questa lettura prova solo il filtro (lo darebbe anche l'estensione da sola): la prova che
      // Postgres filtra da se' e' la suite d'isolamento con la RLS accesa e i test "query grezze".
      const found = await withOrganization(org.id, () => prisma.tag.findMany());
      expect(found.map((t) => t.id)).toEqual([tag.id]);
    } finally {
      await platformDb.tag.deleteMany({ where: { organizationId: org.id } });
      await deleteTestOrganization({ where: { id: org.id } });
    }
  });

  it("(c) il valore non sopravvive alla richiesta: due aziende in sequenza su una sola connessione", async () => {
    // Pool di una connessione: le richieste successive riusano per forza la stessa.
    const single = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL_APP, max: 1 }) });
    try {
      const read = async (organizationId: string) => {
        const [, rows] = await single.$transaction([
          single.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`,
          single.$queryRaw<{ v: string }[]>`SELECT current_setting('app.organization_id', true) AS v`,
        ]);
        return rows[0].v;
      };
      expect(await read("org-a")).toBe("org-a");
      expect((await single.$queryRaw<{ v: string | null }[]>`SELECT current_setting('app.organization_id', true) AS v`)[0].v || "").toBe("");
      expect(await read("org-b")).toBe("org-b");
    } finally {
      await single.$disconnect();
    }
    // E con il client vero: due contesti diversi, uno dopo l'altro, ognuno vede il suo.
    const a = await withOrganization("org-a", () => prisma.$queryRaw<{ v: string }[]>`SELECT current_setting('app.organization_id', true) AS v`);
    const b = await withOrganization("org-b", () => prisma.$queryRaw<{ v: string }[]>`SELECT current_setting('app.organization_id', true) AS v`);
    expect([a[0].v, b[0].v]).toEqual(["org-a", "org-b"]);
  });

  it("(d) il SQL grezzo senza contesto lancia MissingOrganizationError", async () => {
    await expect(prisma.$queryRaw`SELECT 1`).rejects.toBeInstanceOf(MissingOrganizationError);
    await expect(prisma.$executeRaw`SELECT 1`).rejects.toBeInstanceOf(MissingOrganizationError);
    await expect(prisma.$queryRawUnsafe("SELECT 1")).rejects.toBeInstanceOf(MissingOrganizationError);
    await expect(prisma.$executeRawUnsafe("SELECT 1")).rejects.toBeInstanceOf(MissingOrganizationError);
  });

  // (e) Con le policy e `hub_app` NOBYPASSRLS: il fail chiuso e' reale.
  it("(e) le relazioni d'azienda annidate da un modello esente vedono le loro righe", async () => {
    const org = await createTestOrganization({ data: { name: "ZIntegTest Rls E", settings: { create: {} } } });
    const user = await platformDb.user.create({
      data: { name: "ZInteg Rls E", email: `zinteg-rls-e-${Date.now()}@example.test`, memberships: { create: { organizationId: org.id, role: "owner" } } },
    });
    try {
      await withOrganization(org.id, async () => {
        const withMemberships = await prisma.user.findUnique({ where: { id: user.id }, include: { memberships: true } });
        expect(withMemberships?.memberships).toHaveLength(1);
        const owners = await prisma.user.findMany({ where: { id: user.id, memberships: { some: { role: "owner" } } } });
        expect(owners).toHaveLength(1);
        const withSettings = await prisma.organization.findUnique({ where: { id: org.id }, include: { settings: true } });
        expect(withSettings?.settings).not.toBeNull();
      });
      // Senza contesto: nessun errore, ma l'utente non si legge (policy per membership, fail chiuso).
      const bare = await prisma.user.findUnique({ where: { id: user.id }, include: { memberships: true } });
      expect(bare).toBeNull();
    } finally {
      await platformDb.membership.deleteMany({ where: { userId: user.id } });
      await platformDb.user.delete({ where: { id: user.id } });
      await platformDb.organizationSettings.deleteMany({ where: { organizationId: org.id } });
      await deleteTestOrganization({ where: { id: org.id } });
    }
  });
});

/**
 * Le policy viste dal ruolo app, con SQL grezzo su `appBase` (nessun filtro
 * dell'estensione): e' Postgres, da solo, a tenere separate le aziende.
 * Il contesto si imposta a mano con `set_config(..., true)` nella transazione.
 */
describe.skipIf(!hasAppRole)("policy RLS: query grezze sul ruolo app", () => {
  const stamp = Date.now();
  let orgA = "";
  let orgB = "";
  let taskA = "";
  let taskB = "";
  let invoiceB = "";

  const context = (organizationId: string) => appBase.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;

  beforeAll(async () => {
    orgA = (await createTestOrganization({ data: { name: "ZIntegTest Policy A" } })).id;
    orgB = (await createTestOrganization({ data: { name: "ZIntegTest Policy B" } })).id;
    taskA = (await platformDb.task.create({ data: { organizationId: orgA, code: `ZP-A-${stamp}`, title: "zinteg policy A" } })).id;
    taskB = (await platformDb.task.create({ data: { organizationId: orgB, code: `ZP-B-${stamp}`, title: "zinteg policy B" } })).id;
    const user = await platformDb.user.create({ data: { name: "ZInteg Policy", email: `zinteg-policy-${stamp}@example.test` } });
    const client = await platformDb.client.create({ data: { organizationId: orgB, name: "ZInteg Policy Client" } });
    invoiceB = (
      await platformDb.invoice.create({
        data: { organizationId: orgB, clientId: client.id, issuedByUserId: user.id, number: `ZP-${stamp}`, numberingScope: "organization", issuerTaxRegime: "ordinario" },
      })
    ).id;
  });

  afterAll(async () => {
    await platformDb.invoiceLine.deleteMany({ where: { invoiceId: invoiceB } });
    await platformDb.invoice.deleteMany({ where: { id: invoiceB } });
    await platformDb.client.deleteMany({ where: { organizationId: orgB } });
    await platformDb.user.deleteMany({ where: { email: `zinteg-policy-${stamp}@example.test` } });
    await platformDb.task.deleteMany({ where: { id: { in: [taskA, taskB] } } });
    await platformDb.task.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
    await deleteTestOrganizations({ where: { id: { in: [orgA, orgB] } } });
  });

  const insertTask = (organizationId: string, code: string) =>
    appBase.$executeRaw`INSERT INTO "Task" ("id", "organizationId", "code", "title", "updatedAt") VALUES (${`zp-${code}`}, ${organizationId}, ${code}, 'x', now())`;

  it("(1) una SELECT senza filtro sotto B non conta le righe di A", async () => {
    const [, countB] = await appBase.$transaction([
      context(orgB),
      appBase.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "Task" WHERE "code" LIKE ${`ZP-%-${stamp}`}`,
    ]);
    expect(Number(countB[0].n)).toBe(1);
    const [, ids] = await appBase.$transaction([context(orgB), appBase.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Task"`]);
    expect(ids.map((r) => r.id)).toContain(taskB);
    expect(ids.map((r) => r.id)).not.toContain(taskA);
  });

  it("(2) un INSERT con l'azienda di A sotto B e' rifiutato", async () => {
    await expect(appBase.$transaction([context(orgB), insertTask(orgA, `ZP-INS-${stamp}`)])).rejects.toThrow(/row-level security/);
  });

  it("(3) un UPDATE che sposta una riga di B su A e' rifiutato (WITH CHECK)", async () => {
    await expect(
      appBase.$transaction([context(orgB), appBase.$executeRaw`UPDATE "Task" SET "organizationId" = ${orgA} WHERE "id" = ${taskB}`]),
    ).rejects.toThrow(/row-level security/);
    const row = await platformDb.task.findUnique({ where: { id: taskB } });
    expect(row?.organizationId).toBe(orgB);
  });

  it("(4) UPDATE e DELETE su una riga di A sotto B toccano 0 righe", async () => {
    const [, updated, deleted] = await appBase.$transaction([
      context(orgB),
      appBase.$executeRaw`UPDATE "Task" SET "title" = 'manomessa' WHERE "id" = ${taskA}`,
      appBase.$executeRaw`DELETE FROM "Task" WHERE "id" = ${taskA}`,
    ]);
    expect(updated).toBe(0);
    expect(deleted).toBe(0);
    const row = await platformDb.task.findUnique({ where: { id: taskA } });
    expect(row?.title).toBe("zinteg policy A");
  });

  it("(5) senza contesto: SELECT conta 0 e INSERT fallisce", async () => {
    const rows = await appBase.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "Task"`;
    expect(Number(rows[0].n)).toBe(0);
    await expect(insertTask(orgA, `ZP-NOCTX-${stamp}`)).rejects.toThrow(/row-level security|organization/i);
  });

  it("(6) una riga figlia con l'azienda di A sotto B e' negata anche se il genitore e' di B", async () => {
    await expect(
      appBase.$transaction([
        context(orgB),
        appBase.$executeRaw`INSERT INTO "InvoiceLine" ("id", "organizationId", "invoiceId", "title", "quantity", "unitPrice", "lineTotal", "updatedAt") VALUES (${`zp-line-${stamp}`}, ${orgA}, ${invoiceB}, 'riga', 1, 1, 1, now())`,
      ]),
    ).rejects.toThrow(/row-level security/);
    expect(await platformDb.invoiceLine.count({ where: { invoiceId: invoiceB } })).toBe(0);
  });
});
