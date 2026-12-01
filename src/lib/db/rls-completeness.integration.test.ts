import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { RLS_EXEMPT_MODELS, RLS_MEMBERSHIP_MODELS, readSchemaModels } from "./rls-models";

/** Legge il catalogo con la connessione del proprietario (DATABASE_URL), non con i ruoli RLS. */
const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

afterAll(async () => {
  await client.$disconnect();
});

describe("completezza delle policy RLS", () => {
  const models = readSchemaModels().filter((m) => m.hasOrganizationId && !(m.name in RLS_EXEMPT_MODELS));

  it("lo schema ha modelli d'azienda", () => {
    expect(models.length).toBeGreaterThan(40);
  });

  it.each(models.map((m) => [m.name, m.table]))("%s: RLS attiva, forzata e con la policy", async (name, table) => {
    const hint = `Il modello ${name} ha organizationId ma non la policy: lancia pnpm db:rls-migration (node scripts/db/generate-rls-migration.ts) e metti il file in una nuova migration`;
    const classes = await client.$queryRaw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE relname = ${table} AND relnamespace = current_schema()::regnamespace`;
    expect(classes[0]?.relrowsecurity, hint).toBe(true);
    expect(classes[0]?.relforcerowsecurity, hint).toBe(true);
    // Le policy PERMISSIVE si combinano in OR: una seconda aprirebbe la tabella.
    const count = await client.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = ${table}`;
    expect(count[0].n, `${name} ha policy in piu' oltre a hub_organization_isolation`).toBe(1);
    const policies = await client.$queryRaw<{ cmd: string; qual: string | null; with_check: string | null }[]>`
      SELECT cmd, qual, with_check FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = ${table} AND policyname = 'hub_organization_isolation'`;
    expect(policies, hint).toHaveLength(1);
    expect(policies[0].cmd, hint).toBe("ALL");
    expect(policies[0].qual, hint).toContain("hub_current_organization_id");
    expect(policies[0].with_check, hint).toContain("hub_current_organization_id");
  });

  it.each(Object.entries(RLS_MEMBERSHIP_MODELS))("%s: RLS attiva e forzata, solo le policy per membership dichiarate", async (name, { policies }) => {
    const classes = await client.$queryRaw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE relname = ${name} AND relnamespace = current_schema()::regnamespace`;
    expect(classes[0]?.relrowsecurity).toBe(true);
    expect(classes[0]?.relforcerowsecurity).toBe(true);
    const found = await client.$queryRaw<{ policyname: string; cmd: string }[]>`
      SELECT policyname, cmd FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = ${name} ORDER BY policyname`;
    expect(found.map((p) => p.policyname)).toEqual([...policies].sort());
    // Mai ALL e mai DELETE: hub_app non cancella (User: nemmeno INSERT; UserProfile: INSERT per le upsert).
    const cmds = found.map((p) => p.cmd);
    expect(cmds).not.toContain("ALL");
    expect(cmds).not.toContain("DELETE");
    expect(cmds).toContain("SELECT");
    expect(cmds.includes("INSERT")).toBe(name === "UserProfile");
  });
});
