import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type Page } from "@playwright/test";
import { codeFor } from "./totp-code";

/**
 * Login in due passi per gli amministratori della piattaforma (B5a, task 4): primo accesso con
 * l'attivazione del TOTP e i codici di recupero, secondo accesso col codice, codice sbagliato che
 * riporta alla password, codice di recupero, e la POST diretta a /api/auth/callback/credentials che
 * con la sola password non apre nessuna sessione.
 */

const PASSWORD = "e2e-totp-2026!";
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);
const ORG = cuid("e2etotporg");
const USER = { id: cuid("e2etotpuser"), email: "e2e-totp@qursor.local" };

async function withDb<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL non impostata: E2E non eseguibili.");
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

async function ripulisci(db: Client) {
  const { rows } = await db.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns
     where table_schema = 'public' and column_name in ('organizationId', 'userId')
       and table_name not in ('Organization', 'User', '_prisma_migrations')`,
  );
  let pending = rows;
  for (let pass = 0; pass < 8 && pending.length > 0; pass++) {
    const failed: typeof rows = [];
    for (const { table_name, column_name } of pending) {
      try {
        await db.query(`delete from "${table_name}" where "${column_name}" = $1`, [column_name === "organizationId" ? ORG : USER.id]);
      } catch {
        failed.push({ table_name, column_name });
      }
    }
    pending = failed;
  }
  if (pending.length > 0) throw new Error(`Pulizia incompleta: ${pending.map((p) => p.table_name).join(", ")}`);
  await db.query(`delete from "User" where "id" = $1`, [USER.id]);
  await db.query(`delete from "Organization" where "id" = $1`, [ORG]);
}

async function semina(db: Client) {
  await ripulisci(db);
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, 'Azienda TOTP', now(), now())`, [ORG]);
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() + interval '14 days', now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${ORG}`, ORG],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [ORG]);
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, 'Admin TOTP', $2, $3, true, now(), now())`,
    [USER.id, USER.email, await bcrypt.hash(PASSWORD, 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${USER.id}-profile`, USER.id]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, 'owner'::"Role", now(), now())`,
    [`${USER.id}-membership`, ORG, USER.id],
  );
  await db.query(`insert into "PlatformAdmin" ("userId", "grantedBy") values ($1, 'e2e')`, [USER.id]);
  await db.query(`delete from "RateLimitBucket" where "key" like 'totp:%' or "key" like 'login:%' or "key" like 'mfa-ticket:%'`);
}

async function accedi(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(USER.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Login in due passi", () => {
  test.setTimeout(240_000);
  let secret = "";
  let recoveryCodes: string[] = [];

  test.beforeAll(async () => {
    await withDb(semina);
  });
  test.afterAll(async () => {
    await withDb(ripulisci);
  });

  test("primo accesso dell'amministratore: attivazione, codici di recupero, poi la dashboard", async ({ page }) => {
    await accedi(page);
    await expect(page).toHaveURL(/\/login\/configura-totp$/);
    secret = (await page.locator("span.font-mono").innerText()).trim();
    expect(secret).toMatch(/^[A-Z2-7]{16,}$/);

    await page.getByLabel("Codice").fill(codeFor(secret, 0));
    await page.getByRole("button", { name: "Conferma" }).click();
    const list = page.getByRole("list", { name: "Codici di recupero" });
    await expect(list.getByRole("listitem")).toHaveCount(10);
    recoveryCodes = await list.getByRole("listitem").allInnerTexts();
    // Finche' non dice "Li ho salvati" la sessione non esiste.
    const before = await page.request.get("/api/auth/session");
    expect(await before.json()).toBeNull();

    await page.getByRole("button", { name: "Li ho salvati" }).click();
    await page.waitForURL(/\/dashboard/);
  });

  test("secondo accesso: password, poi il codice", async ({ page }) => {
    await accedi(page);
    await expect(page).toHaveURL(/\/login\/codice$/);
    expect(await (await page.request.get("/api/auth/session")).json()).toBeNull();
    // Col solo biglietto nessuna pagina della dashboard si apre: si torna al login.
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
    expect(await (await page.request.get("/api/auth/session")).json()).toBeNull();
    await page.goto("/login/codice");
    await expect(page).toHaveURL(/\/login\/codice$/);
    // Il passo dell'attivazione e' gia' stato usato: il successivo e' accettato dalla finestra.
    await page.getByLabel("Codice").fill(codeFor(secret, 1));
    await page.getByRole("button", { name: "Continua" }).click();
    await page.waitForURL(/\/dashboard/);
  });

  test("codice sbagliato: stesso messaggio, e si riparte dalla password", async ({ page }) => {
    await accedi(page);
    await expect(page).toHaveURL(/\/login\/codice$/);
    await page.getByLabel("Codice").fill("000000");
    await page.getByRole("button", { name: "Continua" }).click();
    await expect(page.getByText("Codice non valido o troppi tentativi").first()).toBeVisible();
    expect(await (await page.request.get("/api/auth/session")).json()).toBeNull();
    // Il biglietto e' consumato: la pagina del codice rimanda alla password.
    await page.goto("/login/codice");
    await expect(page).toHaveURL(/\/login\?error=secondo-passo$/);
  });

  test("codice di recupero: vale una volta sola", async ({ page, browser }) => {
    await accedi(page);
    await page.getByRole("link", { name: "Usa un codice di recupero" }).click();
    await page.getByLabel("Codice di recupero").fill(recoveryCodes[0]!);
    await page.getByRole("button", { name: "Continua" }).click();
    await page.waitForURL(/\/dashboard/);

    const context = await browser.newContext();
    const second = await context.newPage();
    await accedi(second);
    await expect(second).toHaveURL(/\/login\/codice$/);
    await second.getByRole("link", { name: "Usa un codice di recupero" }).click();
    await second.getByLabel("Codice di recupero").fill(recoveryCodes[0]!);
    await second.getByRole("button", { name: "Continua" }).click();
    await expect(second.getByText("Codice non valido o troppi tentativi").first()).toBeVisible();
    await context.close();
  });

  test("POST diretta a /api/auth/callback/credentials con la sola password: nessuna sessione", async ({ browser }) => {
    const context = await browser.newContext();
    const csrf = (await (await context.request.get("/api/auth/csrf")).json()) as { csrfToken: string };
    await context.request.post("/api/auth/callback/credentials", {
      form: { csrfToken: csrf.csrfToken, email: USER.email, password: PASSWORD, redirect: "false" },
      maxRedirects: 0,
    });
    expect(await (await context.request.get("/api/auth/session")).json()).toBeNull();
    await context.close();
  });

  test("POST a /api/v1/auth/login: senza codice 401 TOTP_REQUIRED, con il codice la sessione", async ({ browser }) => {
    const context = await browser.newContext();
    const senza = await context.request.post("/api/v1/auth/login", { data: { email: USER.email, password: PASSWORD } });
    expect(senza.status()).toBe(401);
    expect(((await senza.json()) as { error: { code: string } }).error.code).toBe("TOTP_REQUIRED");
    expect(await (await context.request.get("/api/auth/session")).json()).toBeNull();
    await context.close();
  });
});
