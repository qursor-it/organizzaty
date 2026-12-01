import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { emailsTo, waitForEmail, waitForEmailCount } from "./mail-helpers";
import {
  E2E_PLATFORM_ADMIN as ADMIN,
  E2E_REGISTRATION as R,
  removePlatformAdmin,
  removeRegistrationFixtures,
  resetRegistrationLimits,
  restoreRegistrationFixtures,
  seedPlatformAdmin,
  seedRegistrationFixtures,
  type PlatformSettingsSnapshot,
} from "./seed";
import { startSmtpStub, type SmtpStub } from "./smtp-stub";
import { codeFor } from "./totp-code";

/**
 * Registrazione aperta (C1, task 12a), con lo stub SMTP. Gira sul terzo server dell'app (playwright.config.ts,
 * 127.0.0.1:E2E_REGISTRATION_PORT), che ha APP_URL=https://registrazione.qursor.test: il pannello rifiuta di
 * accendere la registrazione con un APP_URL http o localhost e la regola non si allenta per i test. I link
 * nelle email puntano a quel nome finto: lo spec ne prende il percorso e lo apre sul server vero.
 *
 * Casi: (a) registrazione completa con l'interruttore acceso dal pannello da un amministratore con TOTP,
 * ingresso nella dashboard in prova e senza dati di altre aziende; (h) il pannello mostra l'origine "Registrazione";
 * (b) login prima della conferma rifiutato, link scaduto, nuovo link che funziona e vecchio che no; (c) stessa
 * email due volte; (d) raffica dallo stesso IP; (e) tetto giornaliero e registrazione in attesa che non si perde;
 * (g) invito pendente; (f) interruttore spento dal pannello: `/registrati` chiusa e link gia' mandato che non
 * crea l'account; infine la pagina di accesso dopo un ingresso fallito. Google non e' provabile qui (checklist a mano).
 */

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");
const BASE = `http://127.0.0.1:${process.env.E2E_REGISTRATION_PORT ?? "3200"}`;
const PASSWORD = "scelta-dopo-la-conferma-2026!";
const mailOf = (label: string) => `${R.emailPrefix}${label}@qursor.local`;

const MAIN = { name: "Maria Registrata", email: mailOf("principale"), org: "Registrata Srl E2E" };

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

/** Contesto anonimo con un IP suo (x-forwarded-for): i limiti per IP non si mescolano tra i casi. */
async function anonymous(browser: Browser, ip: string): Promise<BrowserContext> {
  return browser.newContext({ baseURL: BASE, extraHTTPHeaders: { "x-forwarded-for": ip } });
}

/** Il percorso del link di conferma nell'ultima email (l'origine e' quella finta di APP_URL). */
function confirmPath(mail: string): string {
  const m = /https:\/\/registrazione\.qursor\.test(\/registrati\/conferma\/[A-Za-z0-9_-]+)/.exec(mail);
  if (!m) throw new Error("Link di conferma non trovato nell'email");
  return m[1]!;
}

async function submitRequest(page: Page, v: { name: string; email: string; org: string }): Promise<string> {
  await page.goto("/registrati");
  await page.getByLabel("Il tuo nome").fill(v.name);
  await page.getByLabel("Email", { exact: true }).fill(v.email);
  await page.getByLabel("Nome dell'azienda").fill(v.org);
  await page.getByLabel(/Ho letto e accetto/).check();
  await page.getByRole("button", { name: "Crea l'account" }).click();
  const status = page.getByRole("status");
  await expect(status).toContainText("Ti abbiamo scritto per confermare l'indirizzo");
  return (await status.innerText()).trim();
}

async function choosePassword(page: Page) {
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Conferma la password").fill(PASSWORD);
  await page.getByRole("button", { name: "Crea l'account" }).click();
}

/** Il form di una scheda del pannello, riconosciuto dal titolo. */
function card(page: Page, titolo: string) {
  return page.locator("form", { has: page.getByRole("heading", { name: titolo, exact: true }) });
}

async function setSwitch(admin: Page, open: boolean) {
  await admin.goto("/piattaforma/piani");
  const form = card(admin, "Registrazione con email");
  await form.getByLabel("Motivo (almeno 10 caratteri)").fill(open ? "Apertura per la prova e2e" : "Chiusura per la prova e2e");
  await form.getByRole("button", { name: open ? "Apri la registrazione" : "Chiudi la registrazione" }).click();
  await expect(async () => {
    const { rows } = await withDb((db) => db.query<{ o: boolean }>(`select "registrationOpen" as o from "PlatformSettings" where "id" = 'platform'`));
    expect(rows[0]!.o).toBe(open);
  }).toPass({ timeout: 15_000 });
}

async function setCap(cap: number) {
  await withDb((db) => db.query(`update "PlatformSettings" set "registrationDailyCap" = $1 where "id" = 'platform'`, [cap]));
}

async function ripulisciConRiprova() {
  // Il server puo' avere ancora una richiesta in corso: pausa, pulizia, passata di conferma.
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 700));
    try {
      await withDb(async (db) => {
        await removeRegistrationFixtures(db);
        await removePlatformAdmin(db);
      });
    } catch (error) {
      // Si riprova; all'ultimo giro l'errore esce, una pulizia incompleta non deve passare in silenzio.
      if (i === 2) throw error;
    }
  }
}

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } });

test.describe.serial("Registrazione aperta", () => {
  test.setTimeout(240_000);
  let stub: SmtpStub;
  let dir = "";
  let snapshot: PlatformSettingsSnapshot | undefined;
  let adminContext: BrowserContext;
  let admin: Page;
  let sentText = "";
  let mainOrgId = "";

  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "e2e-smtp-registrazione-"));
    stub = await startSmtpStub({ dir, port: SMTP_PORT });
    snapshot = await withDb(async (db) => {
      await removePlatformAdmin(db);
      const saved = await seedRegistrationFixtures(db);
      await seedPlatformAdmin(db);
      await resetRegistrationLimits(db);
      return saved;
    });
  });

  test.afterAll(async () => {
    await adminContext?.close();
    await stub?.close();
    rmSync(dir, { recursive: true, force: true });
    try {
      await ripulisciConRiprova();
    } finally {
      // Anche se la pulizia fallisce o il seed non e' arrivato in fondo (snapshot assente): impostazioni a posto.
      await withDb((db) => restoreRegistrationFixtures(db, snapshot));
    }
    await ripulisciConRiprova();
  });

  test("(a) con l'interruttore spento /registrati e' chiusa; l'amministratore con TOTP lo accende dal pannello", async ({ browser }) => {
    const visitor = await anonymous(browser, "10.20.1.1");
    const page = await visitor.newPage();
    await page.goto("/registrati");
    await expect(page.getByText("Le registrazioni non sono ancora aperte.")).toBeVisible();
    await visitor.close();

    adminContext = await browser.newContext({ baseURL: BASE, extraHTTPHeaders: { "x-forwarded-for": "10.20.1.2" } });
    admin = await adminContext.newPage();
    await admin.goto("/login");
    await admin.getByLabel("Email").fill(ADMIN.email);
    await admin.getByLabel("Password").fill(ADMIN.password);
    await admin.getByRole("button", { name: "Accedi", exact: true }).click();
    await expect(admin).toHaveURL(/\/login\/configura-totp$/);
    const secret = (await admin.locator("span.font-mono").innerText()).trim();
    await admin.getByLabel("Codice").fill(codeFor(secret, 0));
    await admin.getByRole("button", { name: "Conferma" }).click();
    await admin.getByRole("button", { name: "Li ho salvati" }).click();
    await admin.waitForURL(/\/dashboard/);

    // I prerequisiti sono tutti a posto (SMTP dello stub, APP_URL https pubblico, testi, fascia): niente "manca".
    await admin.goto("/piattaforma/piani");
    await expect(card(admin, "Registrazione con email").getByText("Per aprire manca:")).toHaveCount(0);
    await setSwitch(admin, true);
  });

  test("(a) registrazione completa: modulo, email di conferma, password, dashboard in prova senza dati di altre aziende", async ({ browser }) => {
    const ctx = await anonymous(browser, "10.20.2.1");
    const page = await ctx.newPage();
    sentText = await submitRequest(page, MAIN);
    const mail = await waitForEmail(dir, MAIN.email);
    expect(mail).toContain("Registrata Srl E2E");

    await page.goto(confirmPath(mail));
    await expect(page.getByText(MAIN.email)).toBeVisible();
    await expect(page.getByText(MAIN.org)).toBeVisible();
    await choosePassword(page);
    await page.waitForURL(/\/dashboard/);

    await page.goto("/dashboard/impostazioni#piano");
    await expect(page.getByText(/in prova/i).first()).toBeVisible();
    await expect(page.getByText(R.planName).first()).toBeVisible();

    await page.goto("/dashboard/clienti");
    await expect(page.getByText(R.client.name)).toHaveCount(0);
    await page.goto("/dashboard/utenti");
    await expect(page.getByText(MAIN.email).first()).toBeVisible();
    await expect(page.getByText(R.owner.email)).toHaveCount(0);
    await expect(page.getByText(ADMIN.email)).toHaveCount(0);
    // Azienda in prova nata dalla registrazione: la creazione con password e' spenta, con il perche'.
    await expect(page.getByRole("button", { name: "Crea con password" })).toBeDisabled();
    await expect(page.getByText("Nelle aziende in prova i colleghi si aggiungono con un invito")).toBeVisible();

    const row = await withDb(async (db) => {
      const r = await db.query<{ orgId: string; status: string; source: string; accepted: number }>(
        `select o."id" as "orgId", s."status", o."signupSource" as source,
                (select count(*)::int from "LegalAcceptance" l where l."userId" = u."id") as accepted
         from "User" u join "Membership" m on m."userId" = u."id" join "Organization" o on o."id" = m."organizationId"
         join "Subscription" s on s."organizationId" = o."id" where u."email" = $1`,
        [MAIN.email],
      );
      return r.rows;
    });
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ status: "trial", source: "self_registration", accepted: 2 });
    mainOrgId = row[0]!.orgId;
    await ctx.close();
  });

  test("(h) il pannello mostra l'azienda con origine Registrazione e non l'azienda del pannello", async () => {
    await admin.goto(`/piattaforma?q=${encodeURIComponent(MAIN.org)}&origine=registrazione`);
    const riga = admin.getByRole("row", { name: new RegExp(MAIN.org) });
    await expect(riga).toHaveCount(1);
    await expect(riga).toContainText("Registrazione");
    await admin.goto(`/piattaforma?q=${encodeURIComponent(R.org.name)}&origine=registrazione`);
    await expect(admin.getByText("Nessuna azienda corrisponde ai filtri.")).toBeVisible();
    await admin.goto(`/piattaforma/aziende/${mainOrgId}`);
    await expect(admin.getByText("Registrazione").first()).toBeVisible();
  });

  test("(b) login prima della conferma rifiutato; link scaduto: nuovo link che funziona, vecchio che no", async ({ browser }) => {
    const email = mailOf("scadenza");
    const ctx = await anonymous(browser, "10.20.3.1");
    const page = await ctx.newPage();
    await submitRequest(page, { name: "Sandro Scaduto", email, org: "Scadenza Srl E2E" });
    const first = await waitForEmail(dir, email);

    // Nessun account prima della conferma: il login non entra.
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Accedi", exact: true }).click();
    await expect(page.getByText("Email o password non validi.")).toBeVisible();

    await withDb((db) => db.query(`update "PendingRegistration" set "expiresAt" = now() - interval '1 hour' where "email" = $1`, [email]));
    await page.goto(confirmPath(first));
    await expect(page.getByText("Il link è scaduto.")).toBeVisible();
    await page.getByRole("button", { name: "Ricevi un nuovo link" }).click();
    await expect(page.getByText("Se la richiesta è valida, ti abbiamo mandato un nuovo link")).toBeVisible();

    const second = await waitForEmailCount(dir, email, 2);
    expect(confirmPath(second)).not.toBe(confirmPath(first));

    await page.goto(confirmPath(first));
    await expect(page.getByText("Il link non è valido o è già stato usato.")).toBeVisible();

    await page.goto(confirmPath(second));
    await choosePassword(page);
    await page.waitForURL(/\/dashboard/);
    await ctx.close();
  });

  test("(c) la stessa email due volte: una sola azienda, stesso messaggio, e la seconda riceve 'hai gia' un account'", async ({ browser }) => {
    const ctx = await anonymous(browser, "10.20.4.1");
    const page = await ctx.newPage();
    const again = await submitRequest(page, { ...MAIN, name: "Altra Persona", org: "Seconda Azienda Srl E2E" });
    expect(again).toBe(sentText);
    const mail = await waitForEmailCount(dir, MAIN.email, 2);
    expect(mail).toContain("sola azienda");
    expect(mail).not.toContain("/registrati/conferma/");
    await page.waitForTimeout(1500);
    const counts = await withDb(async (db) => ({
      memberships: (await db.query(`select 1 from "Membership" m join "User" u on u."id" = m."userId" where u."email" = $1`, [MAIN.email])).rowCount,
      second: (await db.query(`select 1 from "Organization" where "name" = 'Seconda Azienda Srl E2E'`)).rowCount,
      pending: (await db.query(`select 1 from "PendingRegistration" where "email" = $1`, [MAIN.email])).rowCount,
    }));
    expect(counts).toEqual({ memberships: 1, second: 0, pending: 0 });
    await ctx.close();
  });

  test("(d) raffica dallo stesso IP: dopo dieci richieste le altre non fanno nulla, con la stessa risposta", async ({ browser }) => {
    const ctx = await anonymous(browser, "10.20.5.1");
    const page = await ctx.newPage();
    const texts: string[] = [];
    for (let i = 1; i <= 11; i++) {
      texts.push(await submitRequest(page, { name: `Raffica ${i}`, email: mailOf(`raffica${i}`), org: `Raffica ${i} Srl E2E` }));
    }
    expect(new Set(texts).size).toBe(1);
    await expect(async () => {
      const { rows } = await withDb((db) => db.query<{ n: number }>(`select count(*)::int as n from "PendingRegistration" where "email" like $1`, [`${R.emailPrefix}raffica%`]));
      expect(rows[0]!.n).toBe(10);
    }).toPass({ timeout: 30_000 });
    await page.waitForTimeout(2500);
    const { rows } = await withDb((db) => db.query<{ n: number }>(`select count(*)::int as n from "PendingRegistration" where "email" like $1`, [`${R.emailPrefix}raffica%`]));
    expect(rows[0]!.n).toBe(10);
    expect(emailsTo(dir, mailOf("raffica11"))).toHaveLength(0);
    await ctx.close();
  });

  test("(e) tetto giornaliero raggiunto: la conferma dice sospese e la registrazione in attesa non si perde", async ({ browser }) => {
    const email = mailOf("tetto");
    const recent = await withDb(async (db) => {
      const r = await db.query<{ n: number }>(
        `select count(*)::int as n from "Organization" where "signupSource" = 'self_registration' and "createdAt" >= now() - interval '24 hours'`,
      );
      return r.rows[0]!.n;
    });
    const ctx = await anonymous(browser, "10.20.6.1");
    const page = await ctx.newPage();
    await submitRequest(page, { name: "Tina Tetto", email, org: "Tetto Srl E2E" });
    const link = confirmPath(await waitForEmail(dir, email));
    // Il tetto si abbassa dopo la richiesta (il contatore globale delle richieste e' tre volte il tetto).
    await setCap(recent);
    await page.goto(link);
    await choosePassword(page);
    await expect(page.getByText("Oggi abbiamo raggiunto il numero massimo di nuove aziende")).toBeVisible();
    const state = await withDb(async (db) => ({
      pending: (await db.query(`select 1 from "PendingRegistration" where "email" = $1`, [email])).rowCount,
      user: (await db.query(`select 1 from "User" where "email" = $1`, [email])).rowCount,
    }));
    expect(state).toEqual({ pending: 1, user: 0 });

    // Il giorno dopo (tetto rialzato) lo stesso link funziona.
    await setCap(recent + 5);
    await page.goto(link);
    await choosePassword(page);
    await page.waitForURL(/\/dashboard/);
    // Il contatore globale delle richieste non deve condizionare i casi dopo (g, f).
    await withDb((db) => db.query(`delete from "RateLimitBucket" where "key" = 'register:global:day'`));
    await ctx.close();
  });

  test("(g) indirizzo con un invito pendente: stessa risposta, nessuna registrazione, la mail dell'invito", async ({ browser }) => {
    const ctx = await anonymous(browser, "10.20.7.1");
    const page = await ctx.newPage();
    const text = await submitRequest(page, { name: "Ivo Invitato", email: R.invitedEmail, org: "Invitato Srl E2E" });
    expect(text).toBe(sentText);
    const mail = await waitForEmail(dir, R.invitedEmail);
    expect(mail).toContain("invito in sospeso");
    expect(mail).not.toContain("/registrati/conferma/");
    await page.waitForTimeout(1500);
    const pending = await withDb((db) => db.query(`select 1 from "PendingRegistration" where "email" = $1`, [R.invitedEmail]));
    expect(pending.rowCount).toBe(0);
    await ctx.close();
  });

  test("(f) interruttore spento dal pannello: /registrati chiusa e il link gia' mandato non crea l'account", async ({ browser }) => {
    const email = mailOf("chiuso");
    const ctx = await anonymous(browser, "10.20.8.1");
    const page = await ctx.newPage();
    await submitRequest(page, { name: "Carla Chiusa", email, org: "Chiusa Srl E2E" });
    const link = confirmPath(await waitForEmail(dir, email));

    await setSwitch(admin, false);

    await page.goto("/registrati");
    await expect(page.getByText("Le registrazioni non sono ancora aperte.")).toBeVisible();
    await page.goto(link);
    await expect(page.getByText("Le registrazioni sono sospese, riprova più tardi.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Crea l'account" })).toHaveCount(0);
    const state = await withDb(async (db) => ({
      pending: (await db.query(`select 1 from "PendingRegistration" where "email" = $1`, [email])).rowCount,
      user: (await db.query(`select 1 from "User" where "email" = $1`, [email])).rowCount,
    }));
    expect(state).toEqual({ pending: 1, user: 0 });
    await ctx.close();
  });

  test("dopo un ingresso fallito la pagina di accesso dice 'Account creato, accedi.'", async ({ browser }) => {
    const ctx = await anonymous(browser, "10.20.9.1");
    const page = await ctx.newPage();
    await page.goto("/login?registrato=1");
    await expect(page.getByText("Account creato, accedi.")).toBeVisible();
    await ctx.close();
  });
});
