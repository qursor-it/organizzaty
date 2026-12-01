import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

/**
 * Fatturazione a due modalità (multi-azienda, fase A3), in una seconda azienda.
 *
 * L'owner di `e2e-azienda` entra una volta con il form di login (nessuna sessione
 * condivisa: è un'altra azienda), compila i dati dell'azienda, passa a "Fattura
 * l'azienda", crea due fatture dall'API con un Bearer e vede la serie unica; a
 * quel punto il cambio di modalità è bloccato. Il profilo non mostra più i dati
 * fiscali personali, e la finanza personale perde le parti aziendali.
 */

const ORG = "e2e-azienda";
const USER = "e2e-azienda-owner";
const EMAIL = "e2e-azienda@qursor.local";
const PASSWORD = "e2e-azienda-2026!";
const CLIENT = "e2e-azienda-cliente";
const TOKEN_ID = "e2e-azienda-token";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const year = new Date().getFullYear();

const apiToken = `hub_e2e${randomBytes(18).toString("base64url")}`;
/** Stessa funzione di `hashToken` in `src/lib/auth/api-token.ts`: non si importa, quel modulo tira dentro il client Prisma. */
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

test.use({ storageState: { cookies: [], origins: [] } });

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

/**
 * Toglie tutto ciò che l'azienda di prova e il suo owner hanno nel database.
 * Le tabelle si scoprono dallo schema (colonne `organizationId` e `userId`):
 * l'app ne riempie di nuove durante il giro (conti, impostazioni, audit...) e un
 * elenco scritto a mano resterebbe indietro. L'ordine delle chiavi esterne non
 * si conosce, quindi si ripassa finché i vincoli lo permettono.
 */
async function ripulisciAzienda(db: Client) {
  const { rows } = await db.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns
     where table_schema = 'public' and column_name in ('organizationId', 'userId')
       and table_name not in ('Organization', 'User', '_prisma_migrations')`,
  );
  const target = (column: string) => (column === "organizationId" ? ORG : USER);
  let pending = rows;
  for (let pass = 0; pass < 8 && pending.length > 0; pass++) {
    const failed: typeof rows = [];
    for (const { table_name, column_name } of pending) {
      try {
        await db.query(`delete from "${table_name}" where "${column_name}" = $1`, [target(column_name)]);
      } catch {
        failed.push({ table_name, column_name });
      }
    }
    pending = failed;
  }
  if (pending.length > 0) {
    throw new Error(`Pulizia di e2e-azienda incompleta: ${pending.map((p) => p.table_name).join(", ")}`);
  }
  await db.query(`delete from "User" where "id" = $1`, [USER]);
  await db.query(`delete from "Organization" where "id" = $1`, [ORG]);
}

/** Ripulisce e riscrive l'azienda di prova: ogni esecuzione parte da zero. */
async function seedAzienda(db: Client) {
  await ripulisciAzienda(db);

  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, 'E2E Azienda', now(), now())`, [ORG]);
  // Senza abbonamento getEntitlements fallisce chiuso: attivo e senza limiti (override -1), come le aziende di prova.
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "storageLimitBytesOverride", "userLimitOverride", "createdAt", "updatedAt")
     select $1, $2, p."id", 'active', -1, -1, now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${ORG}`, ORG],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "invoiceDefaultPrefix", "updatedAt") values ($1, 'EA', now())`, [ORG]);
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt")
     values ($1, 'Owner E2E Azienda', $2, $3, true, now(), now())`,
    [USER, EMAIL, await bcrypt.hash(PASSWORD, 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, ["e2e-azienda-profile", USER]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "invoicePrefix", "createdAt", "updatedAt")
     values ('e2e-azienda-membership', $1, $2, 'owner', 'EP', now(), now())`,
    [ORG, USER],
  );
  await db.query(
    `insert into "Client" ("id", "organizationId", "name", "createdAt", "updatedAt") values ($1, $2, 'Cliente E2E Azienda', now(), now())`,
    [CLIENT, ORG],
  );
  await db.query(
    `insert into "ApiToken" ("id", "organizationId", "userId", "name", "tokenHash", "kind", "createdAt")
     values ($1, $2, $3, 'E2E fatturazione', $4, 'api', now())`,
    [TOKEN_ID, ORG, USER, hashToken(apiToken)],
  );
}

test.describe.serial("Fatturazione a due modalità", () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    await withDb(seedAzienda);
    // Un solo accesso per tutto lo spec: il login ha un rate limit per email.
    context = await browser.newContext({ baseURL: BASE_URL });
    page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Accedi", exact: true }).click();
    await page.waitForURL(/\/dashboard/);
  });

  test.afterAll(async () => {
    await context?.close();
    await withDb(async (db) => {
      await db.query(`delete from "ApiToken" where "id" = $1`, [TOKEN_ID]);
    });
  });

  test("1. senza i dati dell'azienda il cambio di modalità è rifiutato, con il motivo", async () => {
    await page.goto("/dashboard/impostazioni#azienda");
    const card = page.getByTestId("invoicing-card");
    await expect(page.getByTestId("invoicing-mode-state")).toContainText("Fattura ogni professionista");
    await card.getByLabel(/Fattura l'azienda/).check();
    await card.getByRole("button", { name: "Cambia modalità" }).click();
    await expect(page.getByText(/Compila ragione sociale e partita IVA/)).toBeVisible();
  });

  test("2. con i dati compilati la modalità cambia, e il profilo non chiede più i dati fiscali", async () => {
    await page.goto("/dashboard/impostazioni#azienda");

    const identita = page.getByTestId("company-identity-card");
    await identita.getByLabel("Ragione sociale").fill("E2E Azienda Srl");
    await identita.getByLabel("Partita IVA").fill("IT01234567890");
    await identita.getByRole("button", { name: "Salva dati dell'azienda" }).click();
    await expect(page.getByText("Dati dell'azienda salvati")).toBeVisible();

    const card = page.getByTestId("invoicing-card");
    await card.getByLabel(/Fattura l'azienda/).check();
    await card.getByRole("button", { name: "Cambia modalità" }).click();
    await expect(page.getByText("Modalità di fatturazione cambiata")).toBeVisible();
    await expect(page.getByTestId("invoicing-mode-state")).toContainText("Fattura l'azienda");

    await page.goto("/dashboard/profilo#fatturazione");
    await expect(page.getByTestId("profile-billing-note")).toBeVisible();
    await expect(page.getByLabel("Partita IVA")).toHaveCount(0);
  });

  test("3. due fatture create dall'API portano la serie dell'azienda, e il cambio di modalità si blocca", async ({ playwright }) => {
    const api = await playwright.request.newContext({
      baseURL: BASE_URL,
      extraHTTPHeaders: { Authorization: `Bearer ${apiToken}` },
    });
    try {
      const nuova = { clientId: CLIENT, lines: [{ title: "Consulenza", quantity: 1, unitPrice: 100 }] };
      const prima = await api.post("/api/v1/invoices", { data: nuova });
      expect(prima.status(), await prima.text()).toBe(201);
      const seconda = await api.post("/api/v1/invoices", { data: nuova });
      expect(seconda.status(), await seconda.text()).toBe(201);
      const numeri = [(await prima.json()).data.number, (await seconda.json()).data.number];
      expect(numeri).toEqual([`EA-${year}-001`, `EA-${year}-002`]);
      expect((await prima.json()).data.numberingScope).toBe("organization");
    } finally {
      await api.dispose();
    }

    await page.goto("/dashboard/impostazioni#azienda");
    await expect(page.getByTestId("invoicing-mode-state")).toContainText("sono già state create 2 fatture");
    await expect(page.getByTestId("company-next-number")).toContainText(`EA-${year}-003`);
    await expect(page.getByTestId("invoicing-card").getByRole("button", { name: "Cambia modalità" })).toBeDisabled();
  });

  test("4. la finanza personale non ha le parti aziendali", async () => {
    await page.goto("/dashboard/finanza-personale");
    await expect(page.getByRole("heading", { name: "Finanza personale" })).toBeVisible();
    await expect(page.getByText(/Fatture aziendali incassate da te/)).toHaveCount(0);
    await expect(page.getByText("Aziendale", { exact: true })).toHaveCount(0);
  });
});
