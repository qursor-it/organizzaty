import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { startSmtpStub, type SmtpStub } from "./smtp-stub";

/**
 * Recupero della password (B4, task 5): richiesta dalla pagina di login, email nello stub SMTP,
 * apertura del link, nuova password, login con la nuova. Una seconda scheda con la sessione vecchia
 * finisce al login alla navigazione successiva. Una richiesta per un'email inesistente riceve la
 * stessa risposta e non manda nessuna email.
 *
 * Lo stub SMTP lo avvia e lo chiude questo spec; l'app ci punta dalle variabili SMTP_* di
 * playwright.config.ts (porta E2E_SMTP_PORT). Il server di sviluppo deve partire da Playwright:
 * un `pnpm dev` gia' acceso senza quelle variabili non manderebbe le email allo stub.
 */

const PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");
const OLD_PASSWORD = "e2e-recupero-2026!";
const NEW_PASSWORD = "nuova-password-2026!";
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);
const ORG = cuid("e2erecuperoorg");
const USER = { id: cuid("e2erecuperouser"), email: "e2e-recupero@qursor.local" };
const UNKNOWN_EMAIL = "e2e-non-esiste@qursor.local";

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

/** Toglie tutto cio' che l'azienda di prova e il suo utente hanno nel database. */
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
        if (column_name === "organizationId") await db.query(`delete from "${table_name}" where "${column_name}" = $1`, [ORG]);
        else await db.query(`delete from "${table_name}" where "${column_name}" = $1`, [USER.id]);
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
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, 'Azienda recupero', now(), now())`, [ORG]);
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() + interval '14 days', now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${ORG}`, ORG],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [ORG]);
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, 'Utente Recupero', $2, $3, true, now(), now())`,
    [USER.id, USER.email, await bcrypt.hash(OLD_PASSWORD, 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${USER.id}-profile`, USER.id]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, 'owner'::"Role", now(), now())`,
    [`${USER.id}-membership`, ORG, USER.id],
  );
  // I limiti del recupero (3 all'ora per email) e del login (10 ogni 5 minuti per IP) persistono tra un giro
  // e l'altro e tra le spec: nella suite intera gli accessi delle altre spec consumano il limite del login,
  // e questa spec ne fa diversi di suoi.
  await db.query(`delete from "RateLimitBucket" where "key" like 'pwreset:%' or "key" like 'login:%'`);
}

/** Decodifica quoted-printable: nodemailer spezza le righe lunghe con "=" a capo. */
function decodeQuotedPrintable(raw: string): string {
  return raw
    .replace(/=\r?\n/g, "")
    .replace(/=([0-9A-F]{2})/gi, (_m, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function emailsTo(dir: string, address: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".eml"))
    .map((f) => decodeQuotedPrintable(readFileSync(join(dir, f), "utf8")))
    .filter((m) => new RegExp(`^To:.*${address}`, "mi").test(m));
}

async function attendiEmail(dir: string, address: string): Promise<string> {
  let corpo = "";
  await expect(async () => {
    const found = emailsTo(dir, address);
    expect(found.length).toBeGreaterThan(0);
    corpo = found[found.length - 1]!;
  }).toPass({ timeout: 30_000, intervals: [500] });
  return corpo;
}

async function accedi(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
}

async function richiedi(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByRole("link", { name: "Password dimenticata?" }).click();
  await expect(page).toHaveURL(/\/password-dimenticata$/);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Invia il link" }).click();
  const messaggio = page.getByRole("status");
  await expect(messaggio).toContainText("Se l'indirizzo è registrato, riceverai un'email con il link");
  const testo = await messaggio.innerText();
  await context.close();
  return testo;
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Recupero della password", () => {
  test.setTimeout(240_000);
  let stub: SmtpStub;
  let dir = "";

  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "e2e-smtp-"));
    stub = await startSmtpStub({ dir, port: PORT });
    await withDb(semina);
  });

  test.afterAll(async () => {
    await stub?.close();
    rmSync(dir, { recursive: true, force: true });
    await withDb(ripulisci);
  });

  test("email esistente e inesistente ricevono la stessa risposta, e solo la prima l'email", async ({ browser }) => {
    const esistente = await richiedi(browser, USER.email);
    const inesistente = await richiedi(browser, UNKNOWN_EMAIL);
    expect(inesistente).toBe(esistente);

    await attendiEmail(dir, USER.email);
    // Il lavoro differito dell'indirizzo inesistente non esiste: nessun file a lui destinato.
    expect(emailsTo(dir, UNKNOWN_EMAIL)).toHaveLength(0);
  });

  test("link dall'email, nuova password, login, e la sessione vecchia finisce al login", async ({ browser }) => {
    // Scheda A: sessione aperta prima del recupero.
    const vecchio = await browser.newContext();
    const paginaVecchia = await vecchio.newPage();
    await accedi(paginaVecchia, USER.email, OLD_PASSWORD);
    await paginaVecchia.waitForURL(/\/dashboard/);

    // La richiesta del test precedente e' gia' nello stub: se ne chiede una nuova per essere
    // sicuri che il link usato sia l'ultimo (il precedente si sostituisce).
    const prima = emailsTo(dir, USER.email).length;
    await richiedi(browser, USER.email);
    await expect(async () => expect(emailsTo(dir, USER.email).length).toBeGreaterThan(prima)).toPass({
      timeout: 30_000,
      intervals: [500],
    });
    const corpo = await attendiEmail(dir, USER.email);
    const link = corpo.match(/https?:\/\/[^\s"<>]*\/reimposta-password\/[A-Za-z0-9_-]+/)?.[0];
    expect(link, "link di recupero nell'email").toBeTruthy();
    const path = new URL(link!).pathname;

    // Scheda B: apre il link.
    const contesto = await browser.newContext();
    const pagina = await contesto.newPage();
    const risposta = await pagina.goto(path);
    expect(risposta!.headers()["referrer-policy"]).toBe("no-referrer");
    expect(risposta!.headers()["cache-control"]).toContain("no-store");

    await pagina.getByLabel("Nuova password").fill(NEW_PASSWORD);
    await pagina.getByLabel("Conferma la password").fill("diversa-2026!!");
    await pagina.getByRole("button", { name: "Salva la password" }).click();
    await expect(pagina.locator("p[role=alert]")).toContainText("non coincidono");

    // Dopo l'azione React svuota il modulo: si compilano di nuovo entrambi i campi.
    await pagina.getByLabel("Nuova password").fill(NEW_PASSWORD);
    await pagina.getByLabel("Conferma la password").fill(NEW_PASSWORD);
    await pagina.getByRole("button", { name: "Salva la password" }).click();
    await pagina.waitForURL(/\/login\?reimpostata=1/);
    await expect(pagina.getByText("Password aggiornata, accedi di nuovo.")).toBeVisible();

    // Il reset non apre una sessione: serve il login, e con la password nuova funziona.
    await accedi(pagina, USER.email, NEW_PASSWORD);
    await pagina.waitForURL(/\/dashboard/);

    // La scheda con la sessione vecchia, alla navigazione successiva, va al login.
    await paginaVecchia.goto("/dashboard/impostazioni");
    await expect(paginaVecchia).toHaveURL(/\/login/);

    // Il link e' a uso singolo.
    await pagina.context().clearCookies();
    await pagina.goto(path);
    await expect(pagina.getByText("Il link non è valido o è scaduto.")).toBeVisible();
    await expect(pagina.getByRole("link", { name: "Richiedi un nuovo link" })).toBeVisible();

    await vecchio.close();
    await contesto.close();
  });
});
