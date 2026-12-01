/**
 * Genera l'SQL delle policy RLS (fase B1) per i modelli con organizationId che
 * non ne hanno ancora una in nessuna migration. Lanciato a vuoto non produce
 * niente.
 *
 * Uso: pnpm db:rls-migration [--out <file>]
 *      (pnpm tsx scripts/db/generate-rls-migration.ts)
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RLS_EXEMPT_MODELS, readSchemaModels } from "../../src/lib/db/rls-models";

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");

const HEADER = `-- Row Level Security (fase B1): una policy per ogni tabella con organizationId.
-- File prodotto da scripts/db/generate-rls-migration.ts: per un modello nuovo si
-- rigenera con \`pnpm db:rls-migration --out <file>\` e il file va in una nuova
-- migration. Il test rls-completeness.integration.test.ts lo pretende.
-- Le policy filtrano su hub_current_organization_id() (app.organization_id della
-- sessione, NULL senza contesto: zero righe, fail chiuso). Il superuser e i ruoli
-- BYPASSRLS (hub_platform) ignorano le policy; FORCE le applica anche al
-- proprietario della tabella, se non e' superuser.
`;

function existingPolicyTables(): Set<string> {
  const tables = new Set<string>();
  for (const dir of readdirSync(MIGRATIONS, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = join(MIGRATIONS, dir.name, "migration.sql");
    if (!existsSync(file)) continue;
    const sql = readFileSync(file, "utf8");
    for (const m of sql.matchAll(/CREATE POLICY\s+\S+\s+ON\s+"?(\w+)"?/gi)) tables.add(m[1]);
  }
  return tables;
}

const have = existingPolicyTables();
const missing = readSchemaModels().filter((m) => m.hasOrganizationId && !(m.name in RLS_EXEMPT_MODELS) && !have.has(m.table));

if (missing.length > 0) {
  const body = missing
    .map(
      ({ table }) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY hub_organization_isolation ON "${table}"
  USING ("organizationId" = (SELECT hub_current_organization_id()))
  WITH CHECK ("organizationId" = (SELECT hub_current_organization_id()));
`,
    )
    .join("\n");
  const sql = `${HEADER}\n${body}`;
  const out = process.argv.indexOf("--out");
  if (out !== -1 && process.argv[out + 1]) writeFileSync(process.argv[out + 1], sql);
  else process.stdout.write(sql);
}
