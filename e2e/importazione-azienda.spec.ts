import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { buildDesktopArchive } from "../src/tests/fixtures/desktop-archive";

/**
 * Importazione nell'azienda (C3), livello 2: la scheda «Importa un archivio» con il vero percorso S3
 * (il doppio e2e/s3-stub.ts parla multipart e CORS). Aziende di prova seminate come una registrata
 * da sola: una vuota (importazione riuscita), una con un cliente (scheda nascosta), una vuota per
 * l'archivio danneggiato, una con owner e member. L'interruttore `PlatformSettings.importEnabled`
 * si accende per la prova e si rimette com'era.
 *
 * L'archivio nasce da `buildDesktopArchive`, che vuole il superuser di hub-verify-pg.
 */

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = "e2e-import-2026!";
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);

interface Persona {
  id: string;
  email: string;
  role: "owner" | "member";
}
interface Azienda {
  org: string;
  persone: Persona[];
}

function azienda(nome: string, conMember = false): Azienda {
  const persone: Persona[] = [{ id: cuid(`e2eimp${nome}owner`), email: `e2e-import-${nome}-owner@qursor.local`, role: "owner" }];
  if (conMember) persone.push({ id: cuid(`e2eimp${nome}member`), email: `e2e-import-${nome}-member@qursor.local`, role: "member" });
  return { org: cuid(`e2eimp${nome}org`), persone };
}
const VUOTA = azienda("vuota");
const PIENA = azienda("piena");
const DANNEGGIATA = azienda("rotta");
const CON_MEMBER = azienda("member", true);
const TUTTE = [VUOTA, PIENA, DANNEGGIATA, CON_MEMBER];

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

/** Toglie tutto cio' che un'azienda di prova e i suoi utenti hanno nel database (tabelle scoperte dallo schema). */
async function ripulisci(db: Client, a: Azienda) {
  const userIds = a.persone.map((p) => p.id);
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
        if (column_name === "organizationId") await db.query(`delete from "${table_name}" where "${column_name}" = $1`, [a.org]);
        else await db.query(`delete from "${table_name}" where "${column_name}" = any($1)`, [userIds]);
      } catch {
        failed.push({ table_name, column_name });
      }
    }
    pending = failed;
  }
  if (pending.length > 0) throw new Error(`Pulizia di ${a.org} incompleta: ${pending.map((p) => p.table_name).join(", ")}`);
  await db.query(`delete from "User" where "id" = any($1)`, [userIds]);
  await db.query(`delete from "Organization" where "id" = $1`, [a.org]);
}

/** Come un'azienda registrata da sola: azienda, impostazioni, abbonamento in prova, utenti con password e membership. */
async function semina(db: Client, a: Azienda, nome: string) {
  await ripulisci(db, a);
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, $2, now(), now())`, [a.org, `Azienda import ${nome}`]);
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "storageLimitBytesOverride", "userLimitOverride", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() + interval '14 days', -1, -1, now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${a.org}`, a.org],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [a.org]);
  const hash = await bcrypt.hash(PASSWORD, 4);
  for (const p of a.persone) {
    await db.query(
      `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, $2, $3, $4, true, now(), now())`,
      [p.id, `Utente ${p.id}`, p.email, hash],
    );
    await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${p.id}-profile`, p.id]);
    await db.query(
      `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, $4::"Role", now(), now())`,
      [`${p.id}-membership`, a.org, p.id, p.role],
    );
  }
}

async function accedi(browser: Browser, persona: Persona): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: BASE_URL });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(persona.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
  await page.waitForURL(/\/dashboard/);
  return { context, page };
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Importazione nell'azienda", () => {
  const sessioni: BrowserContext[] = [];
  let zipBuono = "";
  let zipRotto = "";
  let interruttoreOriginale: boolean | null = null;

  test.beforeAll(async () => {
    zipBuono = (await buildDesktopArchive()).zipPath;
    zipRotto = (await buildDesktopArchive({ corruptDump: true })).zipPath;
    await withDb(async (db) => {
      await semina(db, VUOTA, "vuota");
      await semina(db, PIENA, "piena");
      await semina(db, DANNEGGIATA, "rotta");
      await semina(db, CON_MEMBER, "member");
      await db.query(
        `insert into "Client" ("id", "organizationId", "name", "createdAt", "updatedAt") values ($1, $2, 'Cliente gia presente', now(), now())`,
        [`${PIENA.org}-cliente`, PIENA.org],
      );
      const { rows } = await db.query(`select "importEnabled" from "PlatformSettings" where "id" = 'platform'`);
      if (rows.length === 0) throw new Error("Riga PlatformSettings mancante");
      interruttoreOriginale = rows[0].importEnabled as boolean;
      await db.query(`update "PlatformSettings" set "importEnabled" = true, "updatedAt" = now() where "id" = 'platform'`);
    });
  });

  test.afterAll(async () => {
    for (const c of sessioni) await c.close();
    await withDb(async (db) => {
      if (interruttoreOriginale !== null) {
        await db.query(`update "PlatformSettings" set "importEnabled" = $1, "updatedAt" = now() where "id" = 'platform'`, [interruttoreOriginale]);
      }
      for (const a of TUTTE) await ripulisci(db, a);
    });
  });

  test("1. l'owner di un'azienda vuota importa l'archivio e ne vede i dati", async ({ browser }) => {
    const { context, page } = await accedi(browser, VUOTA.persone[0]);
    sessioni.push(context);
    await page.goto("/dashboard/impostazioni#avanzate");
    await expect(page.getByText("Importa un archivio")).toBeVisible();

    // La pagina e' interattiva solo a idratazione avvenuta: il file si sceglie finche' l'input non sparisce.
    const input = page.locator("#import-archive");
    await expect(async () => {
      await input.setInputFiles(zipBuono);
      await expect(input).toHaveCount(0, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });

    const stato = page.getByTestId("import-status");
    await expect(stato).toContainText(/Sto lavorando|In attesa di partire|Importazione completata/, { timeout: 60_000 });
    await expect(stato).toContainText("Importazione completata.", { timeout: 180_000 });
    await expect(page.getByRole("link", { name: "Vai al cruscotto" })).toBeVisible();

    await page.goto("/dashboard/clienti");
    await expect(page.getByText("Cliente 1").first()).toBeVisible();
    await expect(page.getByText("Cliente 2").first()).toBeVisible();
    await page.goto("/dashboard/fatture");
    await expect(page.getByText("FT-2026-0001").first()).toBeVisible();
  });

  test("2. un member non vede la scheda", async ({ browser }) => {
    const { context, page } = await accedi(browser, CON_MEMBER.persone[1]);
    sessioni.push(context);
    await page.goto("/dashboard/impostazioni");
    await expect(page.getByRole("heading", { level: 1, name: "Impostazioni" })).toBeVisible();
    await expect(page.getByText("Importa un archivio")).toHaveCount(0);
  });

  test("3. l'owner di un'azienda con dati non vede la scheda", async ({ browser }) => {
    const { context, page } = await accedi(browser, PIENA.persone[0]);
    sessioni.push(context);
    await page.goto("/dashboard/impostazioni");
    await expect(page.getByRole("heading", { level: 1, name: "Impostazioni" })).toBeVisible();
    await expect(page.getByText("Importa un archivio")).toHaveCount(0);
  });

  test("4. un archivio danneggiato mostra l'errore in italiano e la scheda resta usabile", async ({ browser }) => {
    const { context, page } = await accedi(browser, DANNEGGIATA.persone[0]);
    sessioni.push(context);
    await page.goto("/dashboard/impostazioni#avanzate");
    await expect(page.getByText("Importa un archivio")).toBeVisible();

    const input = page.locator("#import-archive");
    await expect(async () => {
      await input.setInputFiles(zipRotto);
      await expect(input).toHaveCount(0, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });

    await expect(page.getByText("L'archivio è danneggiato o non è valido.").first()).toBeVisible({ timeout: 180_000 });
    await expect(page.locator("#import-archive")).toBeEnabled();
  });
});
