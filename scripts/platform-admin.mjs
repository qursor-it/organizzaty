import "dotenv/config";
import { randomUUID } from "node:crypto";
import { userInfo } from "node:os";
import pg from "pg";

/**
 * Amministratori della piattaforma (B5): `grant|revoke|reset-totp <email>`.
 * Si lancia a mano sul server con `DATABASE_URL` del proprietario di Postgres (le tabelle
 * `PlatformAdmin` e `UserTotp` non sono raggiungibili dall'app). Ogni comando scrive una riga in
 * `PlatformAuditLog`, con l'utente del sistema operativo come `actorEmail`. Idempotente.
 */

const { Client } = pg;

const COMMANDS = ["grant", "revoke", "reset-totp"];
const [command, rawEmail] = process.argv.slice(2);

if (!COMMANDS.includes(command) || !rawEmail) {
  console.error("Uso: node scripts/platform-admin.mjs grant|revoke|reset-totp <email>");
  process.exit(1);
}

if (process.env.HUB_PLATFORM_ADMIN_CONFIRM !== "true") {
  console.error("Rifiuto di procedere: imposta HUB_PLATFORM_ADMIN_CONFIRM=true esplicitamente.");
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL e' obbligatoria.");
  process.exit(1);
}

// Email canonica (minuscola, senza spazi): il database rifiuta le maiuscole.
const email = rawEmail.trim().toLowerCase();
const operator = userInfo().username;

const client = new Client({ connectionString: databaseUrl });
await client.connect();

async function audit(action, user, extra) {
  await client.query(
    `insert into "PlatformAuditLog" ("id", "createdAt", "actorEmail", "action", "entityType", "entityId", "reason", "after")
     values ($1, now(), $2, $3, 'User', $4, $5, $6)`,
    [randomUUID(), operator, action, user.id, "script platform-admin", JSON.stringify({ email: user.email, ...extra })],
  );
}

try {
  await client.query("begin");

  const found = await client.query('select "id", "email" from "User" where "email" = $1 limit 1', [email]);
  const user = found.rows[0];
  if (!user) {
    await client.query("rollback");
    console.error(`Nessun utente con l'email ${email}.`);
    process.exitCode = 1;
  } else if (command === "grant") {
    const r = await client.query(
      `insert into "PlatformAdmin" ("userId", "grantedAt", "grantedBy") values ($1, now(), $2)
       on conflict ("userId") do nothing`,
      [user.id, operator],
    );
    if (r.rowCount === 1) await audit("platform_admin.granted", user, {});
    await client.query("commit");
    console.log(r.rowCount === 1 ? `${email} e' ora amministratore della piattaforma.` : `${email} lo era gia'.`);
  } else if (command === "revoke") {
    const r = await client.query('delete from "PlatformAdmin" where "userId" = $1', [user.id]);
    if (r.rowCount === 1) {
      // Il TOTP esiste solo per gli amministratori (i codici di recupero vanno via in cascata):
      // l'ex amministratore torna alla sola password. passwordChangedAt chiude le sue sessioni, pannello compreso.
      const t = await client.query('delete from "UserTotp" where "userId" = $1', [user.id]);
      await client.query('update "User" set "passwordChangedAt" = now() where "id" = $1', [user.id]);
      await audit("platform_admin.revoked", user, { totpRemoved: t.rowCount === 1 });
    }
    await client.query("commit");
    console.log(
      r.rowCount === 1
        ? `${email} non e' piu' amministratore: TOTP tolto e sessioni chiuse, entra con la sola password.`
        : `${email} non era amministratore.`,
    );
  } else {
    // I codici di recupero vanno via in cascata. passwordChangedAt chiude le sessioni aperte.
    const r = await client.query('delete from "UserTotp" where "userId" = $1', [user.id]);
    await client.query('update "User" set "passwordChangedAt" = now() where "id" = $1', [user.id]);
    await audit("totp.reset", user, { totpRemoved: r.rowCount === 1 });
    await client.query("commit");
    console.log(`TOTP di ${email} azzerato e sessioni chiuse: al prossimo accesso dovra' riattivarlo.`);
    console.log("Lo script non manda l'email di avviso: avvisa tu l'interessato.");
  }
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  await client.end();
}
