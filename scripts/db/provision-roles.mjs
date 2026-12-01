// Provisioning idempotente dei ruoli Postgres per la RLS multi-azienda.
// hub_app: ruolo dell'applicazione, nasce NOBYPASSRLS (RLS attiva).
// hub_platform: ruolo di piattaforma, nasce BYPASSRLS.
// Plan, Subscription e PlatformSettings (B3): hub_app solo in lettura (REVOKE dopo i GRANT).
// PlatformAuditLog (B5): hub_platform solo SELECT e INSERT.
// hub_export: ruolo dell'esportazione dell'azienda, solo lettura (anche su
// _prisma_migrations), con CREATEDB per il database temporaneo dell'export.
// Nasce solo se c'e' HUB_EXPORT_PASSWORD.
// Gira nel container `migrate` (Linux) e su Windows: serve solo `pg`.
import { pathToFileURL } from "node:url";
import pg from "pg";

/** Tabelle di piattaforma (fase B3): hub_app ha il solo SELECT. */
const PLATFORM_TABLES = ["Plan", "Subscription", "PlatformSettings"];

/** Tabelle che usa solo il ruolo piattaforma (rate limit condiviso B3, token di recupero password B4, registrazione aperta C1): hub_app non ha nessun privilegio. */
const PLATFORM_ONLY_TABLES = [
  "RateLimitBucket",
  "PasswordResetToken",
  "PlatformAdmin",
  "UserTotp",
  "TotpRecoveryCode",
  "PlatformAuditLog",
  "PendingRegistration",
  "LegalAcceptance",
  "OrganizationDeletion",
  "AccountErasureToken",
  "PendingStorageOp",
  "PendingUserErasure",
];

/** Registro append-only (B5): hub_platform ha solo SELECT e INSERT. Nessun trigger: lo garantiscono i privilegi. */
const APPEND_ONLY_TABLES = ["PlatformAuditLog"];

/**
 * Crea o aggiorna i ruoli e assegna i grant. Idempotente.
 * A ruolo esistente aggiorna solo la password: gli attributi (BYPASSRLS)
 * li decide l'operatore e un deploy non li riporta mai indietro.
 */
export async function provisionRoles(
  client,
  { appPassword, platformPassword, appRole, platformRole, appBypassRls, exportPassword, exportRole } = {},
) {
  const owner = (await client.query("SELECT current_user AS u")).rows[0].u;
  const defs = [
    {
      role: appRole ?? process.env.HUB_APP_ROLE ?? "hub_app",
      password: appPassword,
      bypass: appBypassRls ?? process.env.HUB_APP_BYPASSRLS === "true",
      app: true,
    },
    {
      role: platformRole ?? process.env.HUB_PLATFORM_ROLE ?? "hub_platform",
      password: platformPassword,
      bypass: true,
    },
  ];
  const ownerId = client.escapeIdentifier(owner);
  for (const { role, password, bypass, app } of defs) {
    const id = client.escapeIdentifier(role);
    const pwd = client.escapeLiteral(password);
    const exists =
      (await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role])).rowCount > 0;
    if (exists) {
      await client.query(`ALTER ROLE ${id} LOGIN PASSWORD ${pwd}`);
    } else {
      await client.query(
        `CREATE ROLE ${id} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE ${bypass ? "BYPASSRLS" : "NOBYPASSRLS"} PASSWORD ${pwd}`,
      );
    }
    await client.query(`GRANT USAGE ON SCHEMA public TO ${id}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${id}`);
    // La storia delle migration e' del proprietario: i ruoli dell'app non la leggono ne' la scrivono.
    // (La tabella manca solo se il provisioning gira prima della prima migrate.)
    if ((await client.query(`SELECT to_regclass('public."_prisma_migrations"') AS t`)).rows[0].t) {
      await client.query(`REVOKE ALL ON TABLE public."_prisma_migrations" FROM ${id}`);
    }
    // Tabelle di piattaforma (B3): l'app le legge, non le scrive. Si scrivono solo da hub_platform.
    // Il REVOKE sta dopo il GRANT ON ALL TABLES, che a ogni deploy le riaprirebbe.
    if (app) {
      for (const t of PLATFORM_TABLES) {
        if ((await client.query(`SELECT to_regclass($1) AS t`, [`public."${t}"`])).rows[0].t) {
          await client.query(`REVOKE INSERT, UPDATE, DELETE ON TABLE public."${t}" FROM ${id}`);
        }
      }
    }
    if (app) {
      for (const t of PLATFORM_ONLY_TABLES) {
        if ((await client.query(`SELECT to_regclass($1) AS t`, [`public."${t}"`])).rows[0].t) {
          await client.query(`REVOKE ALL ON TABLE public."${t}" FROM ${id}`);
        }
      }
    }
    // Registri append-only (B5), dopo il GRANT ON ALL TABLES: solo hub_platform li scrive, e solo in aggiunta.
    if (!app) {
      for (const t of APPEND_ONLY_TABLES) {
        if ((await client.query(`SELECT to_regclass($1) AS t`, [`public."${t}"`])).rows[0].t) {
          await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."${t}" FROM ${id}`);
        }
      }
    }
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${id}`);
    await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${id}`);
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${id}`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${id}`,
    );
  }

  // Importatore (C3): una transazione sola. hub_platform crea gli utenti importati (hub_app non puo'
  // inserire in "User"), poi fa SET LOCAL ROLE hub_app cosi' la RLS controlla ogni riga di azienda.
  // hub_platform e' gia' BYPASSRLS: con questa appartenenza non acquista nessun privilegio in piu'.
  // GRANT e' idempotente (se l'appartenenza c'e' gia', Postgres lo segnala solo come avviso).
  await client.query(`GRANT ${client.escapeIdentifier(defs[0].role)} TO ${client.escapeIdentifier(defs[1].role)}`);

  // M8 (REVOKE a hub_export sulle tabelle di piattaforma) provato e scartato: il `pg_dump --schema-only`
  // dello schema parte da questo ruolo e prende un LOCK ACCESS SHARE su ogni tabella, che richiede SELECT;
  // senza, l'esportazione fallisce in fase schema con "permission denied for table Plan".
  // Le tabelle di piattaforma restano leggibili ma fuori dall'archivio (`excluded` in export.tables.ts).
  // hub_export: sola lettura. Nessun REVOKE su _prisma_migrations (l'archivio
  // ne riporta la storia) e nessun INSERT/UPDATE/DELETE. Senza password non si crea.
  if (exportPassword) {
    const role = exportRole ?? process.env.HUB_EXPORT_ROLE ?? "hub_export";
    const id = client.escapeIdentifier(role);
    const pwd = client.escapeLiteral(exportPassword);
    const exists =
      (await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role])).rowCount > 0;
    if (exists) {
      await client.query(`ALTER ROLE ${id} LOGIN PASSWORD ${pwd}`);
    } else {
      await client.query(
        `CREATE ROLE ${id} LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${pwd}`,
      );
    }
    await client.query(`GRANT USAGE ON SCHEMA public TO ${id}`);
    await client.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${id}`);
    await client.query(`GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO ${id}`);
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} IN SCHEMA public GRANT SELECT ON TABLES TO ${id}`,
    );
  }
}

async function main() {
  const appPassword = process.env.HUB_APP_PASSWORD;
  const platformPassword = process.env.HUB_PLATFORM_PASSWORD;
  if (!appPassword || !platformPassword) {
    console.log("provisioning dei ruoli saltato: HUB_APP_PASSWORD o HUB_PLATFORM_PASSWORD mancanti");
    return;
  }
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL mancante");
    process.exit(1);
  }
  const exportPassword = process.env.HUB_EXPORT_PASSWORD || undefined;
  if (!exportPassword) console.log("hub_export non creato: esportazione non configurata (HUB_EXPORT_PASSWORD mancante)");
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.delete("schema"); // parametro di Prisma, non di pg
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await provisionRoles(client, { appPassword, platformPassword, exportPassword });
    console.log("provisioning dei ruoli completato");
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    // Solo il messaggio, mai l'oggetto intero: niente password nei log.
    console.error("provisioning dei ruoli fallito:", err?.message ?? err);
    process.exit(1);
  });
}
