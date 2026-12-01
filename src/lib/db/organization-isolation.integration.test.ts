import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { platformDb, prisma } from "@/lib/db";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { withOrganization } from "@/lib/organization-context";

/**
 * Per ogni modello dell'azienda: una riga sintetica in A e una in B, inserite
 * in SQL con le FK sospese (session_replication_role = replica, solo qui),
 * con valori ricavati dai tipi delle colonne obbligatorie. Dall'azienda B
 * non si legge, non si modifica e non si cancella la riga di A. Un modello
 * nuovo entra da solo: l'elenco è ORGANIZATION_MODELS.
 * L'isolamento durante e dopo l'importazione (C3) sta in import-isolation.integration.test.ts.
 */
const models = [...ORGANIZATION_MODELS].sort();

/**
 * Client sul proprietario (`DATABASE_URL`, superuser): `session_replication_role`
 * non si imposta con `hub_platform`. Solo per inserire e ripulire le righe di prova.
 */
const ownerDb = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 2 }) });
/** Il campo che identifica la riga: `id` quasi ovunque, `name` per CollabDoc (la sua chiave e' il docName). */
const KEY_FIELD: Record<string, string> = { CollabDoc: "name" };
const keyOf = (model: string) => KEY_FIELD[model] ?? "id";
const rows = new Map<string, { a: string; b: string }>();
let orgA = "";
let orgB = "";

type Column = { column_name: string; data_type: string; udt_name: string };

async function sample(c: Column, rowId: string): Promise<unknown> {
  switch (c.data_type) {
    case "text":
    case "character varying":
      // Le colonne `email` sono canoniche (CHECK di lowercase_emails): minuscolo.
      return c.column_name === "email" ? `${rowId}-${c.column_name}`.toLowerCase() : `${rowId}-${c.column_name}`;
    case "integer":
    case "bigint":
    case "smallint":
    case "numeric":
    case "double precision":
    case "real":
      return 0;
    case "boolean":
      return false;
    case "timestamp without time zone":
    case "timestamp with time zone":
    case "date":
      return new Date();
    case "jsonb":
    case "json":
      return {};
    case "bytea":
      return Buffer.from([0]);
    case "ARRAY":
      return [];
    case "USER-DEFINED": {
      const [label] = await platformDb.$queryRaw<{ enumlabel: string }[]>`
        SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = ${c.udt_name} ORDER BY e.enumsortorder LIMIT 1`;
      return Prisma.sql`${label.enumlabel}::${Prisma.raw(`"${c.udt_name}"`)}`;
    }
    default:
      throw new Error(`Tipo non gestito nel test di isolamento: ${c.data_type} (${c.column_name})`);
  }
}

async function insertRow(table: string, organizationId: string): Promise<string> {
  const columns = await platformDb.$queryRaw<Column[]>`
    SELECT column_name, data_type, udt_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table} AND is_nullable = 'NO' AND column_default IS NULL`;
  const rowId = `ziso-${table}-${organizationId}`;
  const values = new Map<string, unknown>([["organizationId", organizationId]]);
  const key = keyOf(table);
  const hasId = columns.some((c) => c.column_name === key);
  if (hasId) values.set(key, rowId);
  for (const c of columns) if (!values.has(c.column_name)) values.set(c.column_name, await sample(c, rowId));
  const names = Prisma.join([...values.keys()].map((n) => Prisma.raw(`"${n}"`)));
  const params = Prisma.join([...values.values()].map((v) => (v instanceof Prisma.Sql ? v : Prisma.sql`${v}`)));
  await ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.$executeRaw`INSERT INTO ${Prisma.raw(`"${table}"`)} (${names}) VALUES (${params})`;
  });
  return hasId ? rowId : organizationId;
}

const delegate = (model: string) =>
  (prisma as unknown as Record<string, Record<string, (args: unknown) => Promise<unknown>>>)[
    model[0].toLowerCase() + model.slice(1)
  ];

beforeAll(async () => {
  orgA = (await platformDb.organization.create({ data: { name: "ZIntegTest Iso A" } })).id;
  orgB = (await platformDb.organization.create({ data: { name: "ZIntegTest Iso B" } })).id;
  for (const model of models) rows.set(model, { a: await insertRow(model, orgA), b: await insertRow(model, orgB) });
  // La riga generica di Subscription non e' un abbonamento vero e la guardia di blocco (B3) la legge a
  // ogni scrittura: la si porta a una fascia reale, attiva e senza date, cosi' le scritture del test passano.
  const plan = await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } });
  await platformDb.subscription.updateMany({
    where: { organizationId: { in: [orgA, orgB] } },
    data: { planId: plan.id, status: "active", trialEndsAt: null, currentPeriodEndsAt: null },
  });
}, 120_000);

// Pulizia sempre eseguita, anche se un inserimento è fallito a metà: tocca solo
// le righe delle due aziende di prova e le aziende stesse.
afterAll(async () => {
  const ids = [orgA, orgB].filter(Boolean);
  if (ids.length === 0) return;
  await ownerDb.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      for (const model of models) {
        await tx.$executeRaw`DELETE FROM ${Prisma.raw(`"${model}"`)} WHERE "organizationId" IN (${Prisma.join(ids)})`;
      }
      await tx.$executeRaw`DELETE FROM "Organization" WHERE "id" IN (${Prisma.join(ids)})`;
    },
    { timeout: 60_000 },
  );
  await ownerDb.$disconnect();
}, 120_000);

describe.each(models)("isolamento: %s", (model) => {
  it("dall'azienda B la riga di A non si legge, non si modifica e non si cancella", async () => {
    const { a, b } = rows.get(model)!;
    const d = delegate(model);
    const key = keyOf(model);

    // OrganizationSettings non ha `id` (la chiave è organizationId): dentro B
    // si vede solo la riga di B, e chiedere quella di A è un errore esplicito.
    if (model === "OrganizationSettings") {
      await withOrganization(orgB, async () => {
        const seen = (await d.findMany({})) as { organizationId: string }[];
        expect(seen.map((r) => r.organizationId)).toEqual([orgB]);
        await expect(d.findMany({ where: { organizationId: orgA } })).rejects.toThrow();
      });
      return;
    }

    // Subscription (B3) si scrive solo da platformDb: hub_app ha il solo SELECT, quindi
    // l'isolamento si prova sulle letture e la scrittura deve dare "permission denied".
    if (model === "Subscription") {
      await withOrganization(orgB, async () => {
        expect(await d.findMany({ where: { [key]: a } })).toEqual([]);
        expect(await d.count({ where: { [key]: b } })).toBe(1);
        if (process.env.DATABASE_URL_APP?.trim()) {
          // Senza il ruolo app (database di prova col proprietario) il REVOKE non esiste: si prova solo con i ruoli.
          await expect(d.updateMany({ where: { [key]: a }, data: { note: "x" } })).rejects.toThrow(/permission denied/);
          await expect(d.deleteMany({ where: { [key]: a } })).rejects.toThrow(/permission denied/);
        } else {
          expect(((await d.updateMany({ where: { [key]: a }, data: { note: "x" } })) as { count: number }).count).toBe(0);
          expect(((await d.deleteMany({ where: { [key]: a } })) as { count: number }).count).toBe(0);
        }
      });
      await withOrganization(orgA, async () => expect(await d.count({ where: { [key]: a } })).toBe(1));
      return;
    }

    await withOrganization(orgB, async () => {
      expect(await d.findMany({ where: { [key]: a } })).toEqual([]);
      expect(await d.count({ where: { [key]: b } })).toBe(1);
      expect(await d.findFirst({ where: { [key]: a } })).toBeNull();
      expect(((await d.updateMany({ where: { [key]: a }, data: {} })) as { count: number }).count).toBe(0);
      expect(((await d.deleteMany({ where: { [key]: a } })) as { count: number }).count).toBe(0);
    });
    await withOrganization(orgA, async () => expect(await d.count({ where: { [key]: a } })).toBe(1));
  });
});
