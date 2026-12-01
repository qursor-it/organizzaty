import "dotenv/config";
import bcrypt from "bcryptjs";
import pg from "pg";

const { Client } = pg;

const isDevSeed = process.env.HUB_SEED_ADMIN_DEV === "true";

if (!isDevSeed) {
  console.error(
    "Refusing to seed admin: set HUB_SEED_ADMIN_DEV=true explicitly.",
  );
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

// Email canonica (minuscolo): il database rifiuta le maiuscole.
const email = (process.env.HUB_SEED_ADMIN_EMAIL ?? "admin@example.com").trim().toLowerCase();
const password = process.env.HUB_SEED_ADMIN_PASSWORD;

if (!password) {
  console.error(
    "Refusing to seed admin: HUB_SEED_ADMIN_PASSWORD is required (no default password allowed).",
  );
  process.exit(1);
}

const name = process.env.HUB_SEED_ADMIN_NAME ?? "Admin locale";
const id = process.env.HUB_SEED_ADMIN_ID ?? "local-owner";

const passwordHash = await bcrypt.hash(password, 10);
const client = new Client({ connectionString: databaseUrl });

await client.connect();

try {
  await client.query("begin");

  const existing = await client.query(
    'select "id" from "User" where "email" = $1 limit 1',
    [email],
  );

  const userId = existing.rows[0]?.id ?? id;

  await client.query(
    `
      insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt", "deletedAt")
      values ($1, $2, $3, $4, true, now(), now(), null)
      on conflict ("email") do update set
        "name" = excluded."name",
        "isActive" = true,
        "deletedAt" = null,
        "updatedAt" = now()
    `,
    [userId, name, email, passwordHash],
  );

  await client.query(
    `
      insert into "UserProfile" ("id", "userId", "createdAt", "updatedAt")
      values ($1, $2, now(), now())
      on conflict ("userId") do nothing
    `,
    [`${userId}-profile`, userId],
  );

  // Owner dell'azienda di default (la crea la migration 20261003100000_organizations).
  await client.query(
    `
      insert into "Membership" ("id", "organizationId", "userId", "role", "invoiceCurrentYear", "createdAt", "updatedAt")
      values ($1, 'default-organization', $2, 'owner', $3, now(), now())
      on conflict ("organizationId", "userId") do update set "role" = 'owner', "updatedAt" = now()
    `,
    [`${userId}-membership`, userId, new Date().getFullYear()],
  );

  await client.query("commit");
  console.log(`Seeded dev admin: ${email}`);
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  await client.end();
}
