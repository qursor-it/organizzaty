// Test con `node --test scripts/db/provision-roles.test.mjs`. Vitest non lo raccoglie:
// il suo include copre solo src/ e services/ con estensione .ts/.tsx.
// Richiede DATABASE_URL di un Postgres con le migration applicate (hub-verify-pg, 15432).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import pg from "pg";
import { provisionRoles } from "./provision-roles.mjs";

if (!process.env.DATABASE_URL) {
  console.log("provision-roles.test.mjs saltato: serve DATABASE_URL di un Postgres con le migration applicate.");
  process.exit(0);
}
const baseUrl = new URL(process.env.DATABASE_URL);
baseUrl.searchParams.delete("schema");
const n = Date.now();
const appRole = `hub_app_test_${n}`;
const bypassRole = `hub_app_test_${n}_b`;
const platRole = `hub_platform_test_${n}`;
const exportRole = `hub_export_test_${n}`;
const throwaway = [appRole, bypassRole, platRole, exportRole];
const PWD = "pwd-di-prova";

const admin = new pg.Client({ connectionString: baseUrl.toString() });

function asRole(role, password) {
  const u = new URL(baseUrl.toString());
  u.username = role;
  u.password = password;
  return new pg.Client({ connectionString: u.toString() });
}
const bypassOf = async (role) =>
  (await admin.query("SELECT rolbypassrls AS b FROM pg_roles WHERE rolname = $1", [role])).rows[0].b;

async function dropRole(role) {
  const id = admin.escapeIdentifier(role);
  const exists = (await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role])).rowCount > 0;
  if (!exists) return;
  await admin.query(`DROP OWNED BY ${id}`); // revoca grant e default privileges
  await admin.query(`DROP ROLE ${id}`);
}

before(async () => {
  await admin.connect();
  for (const r of throwaway) await dropRole(r);
});
after(async () => {
  for (const r of throwaway) await dropRole(r);
  await admin.end();
});

test("idempotenza, grant, RLS attiva di base", async () => {
  const opts = { appPassword: PWD, platformPassword: PWD, appRole, platformRole: platRole };
  await provisionRoles(admin, opts);
  await provisionRoles(admin, opts); // seconda volta: nessun errore

  assert.equal(await bypassOf(appRole), false);
  assert.equal(await bypassOf(platRole), true);

  const app = asRole(appRole, PWD);
  await app.connect();
  try {
    const r = await app.query('SELECT count(*) FROM "Organization"');
    assert.equal(r.rows.length, 1);
    await assert.rejects(app.query("CREATE TABLE x()"), /permission denied/);
  } finally {
    await app.end();
  }

  const fn = await admin.query(
    "SELECT has_function_privilege($1, 'hub_current_organization_id()', 'EXECUTE') AS ok",
    [appRole],
  );
  assert.equal(fn.rows[0].ok, true);

  // La storia delle migration resta del proprietario, anche dopo una seconda esecuzione.
  for (const role of [appRole, platRole]) {
    for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      const r = await admin.query("SELECT has_table_privilege($1, 'public.\"_prisma_migrations\"', $2) AS ok", [role, priv]);
      assert.equal(r.rows[0].ok, false, `${role} ha ${priv} su _prisma_migrations`);
    }
  }
});

test("a ruolo esistente l'attributo BYPASSRLS non si tocca", async () => {
  const opts = { appPassword: PWD, platformPassword: PWD, appRole, platformRole: platRole };
  await provisionRoles(admin, opts);
  await admin.query(`ALTER ROLE ${admin.escapeIdentifier(appRole)} BYPASSRLS`);
  await provisionRoles(admin, opts);
  assert.equal(await bypassOf(appRole), true);
  await admin.query(`ALTER ROLE ${admin.escapeIdentifier(appRole)} NOBYPASSRLS`);
  await provisionRoles(admin, opts);
  assert.equal(await bypassOf(appRole), false);
});

test("HUB_APP_BYPASSRLS=true crea il ruolo nuovo con la RLS spenta", async () => {
  const prev = process.env.HUB_APP_BYPASSRLS;
  process.env.HUB_APP_BYPASSRLS = "true";
  try {
    await provisionRoles(admin, {
      appPassword: PWD,
      platformPassword: PWD,
      appRole: bypassRole,
      platformRole: platRole,
    });
  } finally {
    if (prev === undefined) delete process.env.HUB_APP_BYPASSRLS;
    else process.env.HUB_APP_BYPASSRLS = prev;
  }
  assert.equal(await bypassOf(bypassRole), true);
});

test("hub_export: sola lettura, CREATEDB, niente BYPASSRLS, password aggiornata a ruolo esistente", async () => {
  const opts = {
    appPassword: PWD,
    platformPassword: PWD,
    appRole,
    platformRole: platRole,
    exportPassword: PWD,
    exportRole,
  };
  await provisionRoles(admin, opts);
  await provisionRoles(admin, opts); // idempotente

  const { rows } = await admin.query(
    "SELECT rolcreatedb, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = $1",
    [exportRole],
  );
  assert.deepEqual(rows[0], { rolcreatedb: true, rolbypassrls: false, rolsuper: false });
  const priv = (table, p) =>
    admin.query("SELECT has_table_privilege($1, $2, $3) AS ok", [exportRole, table, p]);
  assert.equal((await priv('"Task"', "SELECT")).rows[0].ok, true);
  assert.equal((await priv('public."_prisma_migrations"', "SELECT")).rows[0].ok, true);
  for (const p of ["INSERT", "UPDATE", "DELETE"]) {
    assert.equal((await priv('"Task"', p)).rows[0].ok, false, `hub_export ha ${p} su Task`);
  }

  // M8 scartato di proposito: pg_dump (schema dell'export) ha bisogno di SELECT su ogni tabella, comprese
  // quelle di piattaforma. Se qualcuno le revoca, l'esportazione si rompe in fase schema.
  assert.equal((await priv('"PasswordResetToken"', "SELECT")).rows[0].ok, true);

  // Prova reale: l'INSERT fallisce, la SELECT no.
  const exp = asRole(exportRole, PWD);
  await exp.connect();
  try {
    await exp.query('SELECT 1 FROM "Organization" LIMIT 1');
    await assert.rejects(
      exp.query(`INSERT INTO "Tag" ("id", "name") VALUES ('x', 'x')`),
      /permission denied/,
    );
  } finally {
    await exp.end();
  }

  // A ruolo esistente cambia solo la password: gli attributi non si toccano.
  await admin.query(`ALTER ROLE ${admin.escapeIdentifier(exportRole)} NOCREATEDB`);
  await provisionRoles(admin, { ...opts, exportPassword: "altra-password" });
  const after = await admin.query("SELECT rolcreatedb FROM pg_roles WHERE rolname = $1", [exportRole]);
  assert.equal(after.rows[0].rolcreatedb, false);
  const exp2 = asRole(exportRole, "altra-password");
  await exp2.connect();
  await exp2.end();
});

test("senza exportPassword hub_export non si crea", async () => {
  const missing = `hub_export_test_${n}_x`;
  await provisionRoles(admin, {
    appPassword: PWD,
    platformPassword: PWD,
    appRole,
    platformRole: platRole,
    exportRole: missing,
  });
  const r = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [missing]);
  assert.equal(r.rowCount, 0);
});

test("tabelle di piattaforma (B3): hub_app le legge e non le scrive, hub_platform e hub_export come le altre", async () => {
  const opts = {
    appPassword: PWD,
    platformPassword: PWD,
    appRole,
    platformRole: platRole,
    exportPassword: PWD,
    exportRole,
  };
  await provisionRoles(admin, opts);
  await provisionRoles(admin, opts); // il GRANT ON ALL TABLES del secondo giro non deve riaprirle
  const priv = async (role, table, p) =>
    (await admin.query("SELECT has_table_privilege($1, $2, $3) AS ok", [role, `public."${table}"`, p])).rows[0].ok;
  for (const table of ["Plan", "Subscription", "PlatformSettings"]) {
    assert.equal(await priv(appRole, table, "SELECT"), true, `hub_app non legge ${table}`);
    for (const p of ["INSERT", "UPDATE", "DELETE"]) {
      assert.equal(await priv(appRole, table, p), false, `hub_app ha ${p} su ${table}`);
      assert.equal(await priv(platRole, table, p), true, `hub_platform non ha ${p} su ${table}`);
    }
    assert.equal(await priv(platRole, table, "SELECT"), true);
    assert.equal(await priv(exportRole, table, "SELECT"), true, `hub_export non legge ${table}`);
  }
  // Rate limit condiviso (B3): solo hub_platform, hub_app non ha nessun privilegio.
  for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
    assert.equal(await priv(appRole, "RateLimitBucket", p), false, `hub_app ha ${p} su RateLimitBucket`);
    assert.equal(await priv(platRole, "RateLimitBucket", p), true, `hub_platform non ha ${p} su RateLimitBucket`);
  }
  // Token di recupero password (B4): come il rate limit.
  for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
    assert.equal(await priv(appRole, "PasswordResetToken", p), false, `hub_app ha ${p} su PasswordResetToken`);
    assert.equal(await priv(platRole, "PasswordResetToken", p), true, `hub_platform non ha ${p} su PasswordResetToken`);
  }
  // Registrazione aperta (C1): come il rate limit, hub_app non ha nessun privilegio.
  for (const table of ["PendingRegistration", "LegalAcceptance"]) {
    for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      assert.equal(await priv(appRole, table, p), false, `hub_app ha ${p} su ${table}`);
      assert.equal(await priv(platRole, table, p), true, `hub_platform non ha ${p} su ${table}`);
    }
  }
  // Tabelle di piattaforma di B5: hub_app nessun privilegio, hub_platform tutti tranne sul registro.
  for (const table of ["PlatformAdmin", "UserTotp", "TotpRecoveryCode", "PlatformAuditLog"]) {
    for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      assert.equal(await priv(appRole, table, p), false, `hub_app ha ${p} su ${table}`);
    }
  }
  for (const table of ["PlatformAdmin", "UserTotp", "TotpRecoveryCode"]) {
    for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      assert.equal(await priv(platRole, table, p), true, `hub_platform non ha ${p} su ${table}`);
    }
  }
  for (const p of ["SELECT", "INSERT"]) {
    assert.equal(await priv(platRole, "PlatformAuditLog", p), true, `hub_platform non ha ${p} su PlatformAuditLog`);
  }
  for (const p of ["UPDATE", "DELETE", "TRUNCATE"]) {
    assert.equal(await priv(platRole, "PlatformAuditLog", p), false, `hub_platform ha ${p} su PlatformAuditLog`);
  }
  // Le altre tabelle restano scrivibili da hub_app.
  assert.equal(await priv(appRole, "Activity", "UPDATE"), true);
});
