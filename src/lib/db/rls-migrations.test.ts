import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RLS_EXEMPT_MODELS, RLS_MEMBERSHIP_MODELS, readSchemaModels } from "./rls-models";

/**
 * Unit test, senza database: gira anche nello stage `checks` di Jenkins.
 * Legge le migration e verifica che ogni modello con organizationId abbia la sua
 * policy. La prova sul database vero e' rls-completeness.integration.test.ts.
 */
const MIGRATIONS = join(process.cwd(), "prisma", "migrations");

function policies(): { name: string; table: string }[] {
  const found: { name: string; table: string }[] = [];
  for (const dir of readdirSync(MIGRATIONS, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = join(MIGRATIONS, dir.name, "migration.sql");
    if (!existsSync(file)) continue;
    const sql = readFileSync(file, "utf8");
    for (const m of sql.matchAll(/CREATE POLICY\s+"?(\w+)"?\s+ON\s+(?:public\.)?"?(\w+)"?/gi)) {
      found.push({ name: m[1], table: m[2] });
    }
  }
  return found;
}

describe("policy RLS nelle migration", () => {
  const all = policies();
  const models = readSchemaModels().filter((m) => m.hasOrganizationId && !(m.name in RLS_EXEMPT_MODELS));

  it("lo schema ha modelli d'azienda e le migration hanno policy", () => {
    expect(models.length).toBeGreaterThan(40);
    expect(all.length).toBeGreaterThan(40);
  });

  it.each(models.map((m) => [m.name, m.table]))("%s ha hub_organization_isolation in una migration", (name, table) => {
    const hint = `Il modello ${name} ha organizationId ma nessuna migration crea la sua policy: lancia node scripts/db/generate-rls-migration.ts e metti il file in una nuova migration`;
    const own = all.filter((p) => p.table === table);
    expect(
      own.some((p) => p.name === "hub_organization_isolation"),
      hint,
    ).toBe(true);
  });

  it("nessuna tabella ha altre policy oltre a hub_organization_isolation, salvo quelle per membership dichiarate (le permissive si sommano in OR)", () => {
    const declared = new Set(
      Object.entries(RLS_MEMBERSHIP_MODELS).flatMap(([model, { policies }]) =>
        policies.map((name) => `${model}:${name}`),
      ),
    );
    const extra = all.filter((p) => p.name !== "hub_organization_isolation" && !declared.has(`${p.table}:${p.name}`));
    expect(extra, "una policy in piu' puo' aprire la tabella: va rivista a mano").toEqual([]);
  });

  it("ogni modello con policy per membership le ha nelle migration, ENABLE e FORCE comprese", () => {
    const all = readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(MIGRATIONS, d.name, "migration.sql")))
      .map((d) => readFileSync(join(MIGRATIONS, d.name, "migration.sql"), "utf8"))
      .join("\n");
    for (const [model, { policies }] of Object.entries(RLS_MEMBERSHIP_MODELS)) {
      expect(all, model).toMatch(new RegExp(`ALTER TABLE "${model}" ENABLE ROW LEVEL SECURITY`));
      expect(all, model).toMatch(new RegExp(`ALTER TABLE "${model}" FORCE ROW LEVEL SECURITY`));
      for (const name of policies) expect(all, `${model}: ${name}`).toMatch(new RegExp(`CREATE POLICY ${name} ON "${model}"`));
    }
  });
});
