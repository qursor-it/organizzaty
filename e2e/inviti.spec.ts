import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { waitForEmail, emailsTo } from "./mail-helpers";
import { startSmtpStub, type SmtpStub } from "./smtp-stub";

/**
 * Inviti per email (B4, task 8): l'owner invita dal pannello Utenti, l'email arriva allo stub SMTP,
 * la persona apre il link, sceglie la password, fa il login e ha il ruolo e i permessi dell'invito.
 * Un secondo uso dello stesso link dice "invito non valido o già usato".
 *
 * Il secondo caso e' senza SMTP: gira su un secondo server di sviluppo (playwright.config.ts,
 * porta E2E_NO_SMTP_PORT, senza variabili SMTP_*). La finestra di conferma mostra il link una
 * volta sola e il link funziona. Si usa 127.0.0.1 invece di localhost perche' i cookie sono per
 * host e non per porta: le due sessioni owner non devono pestarsi.
 *
 * Lo stub SMTP lo avvia e lo chiude questo spec (porta E2E_SMTP_PORT).
 */

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");
const APP_URL = process.env.BASE_URL ?? "http://localhost:3000";
const NO_SMTP_URL = `http://127.0.0.1:${process.env.E2E_NO_SMTP_PORT ?? "3100"}`;
const OWNER_PASSWORD = "e2e-inviti-owner-2026!";
const INVITEE_PASSWORD = "scelta-dall-invitata-2026!";
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);
const ORG = cuid("e2einvitiorg");
const OWNER = { id: cuid("e2einvitiowner"), email: "e2e-inviti-owner@qursor.local" };
const WITH_MAIL = { name: "Luisa Invitata", email: "e2e-inviti-luisa@qursor.local" };
const WITHOUT_MAIL = { name: "Marco Senza Posta", email: "e2e-inviti-marco@qursor.local" };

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

/** Toglie tutto cio' che l'azienda di prova e i suoi utenti (owner e invitati) hanno nel database. */
async function ripulisci(db: Client) {
  const invitati = await db.query<{ id: string }>(`select "id" from "User" where "email" = any($1)`, [
    [WITH_MAIL.email, WITHOUT_MAIL.email],
  ]);
  const userIds = [OWNER.id, ...invitati.rows.map((r) => r.id)];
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
        else await db.query(`delete from "${table_name}" where "${column_name}" = any($1)`, [userIds]);
      } catch {
        failed.push({ table_name, column_name });
      }
    }
    pending = failed;
  }
  if (pending.length > 0) throw new Error(`Pulizia incompleta: ${pending.map((p) => p.table_name).join(", ")}`);
  await db.query(`delete from "User" where "id" = any($1)`, [userIds]);
  await db.query(`delete from "Organization" where "id" = $1`, [ORG]);
}

/**
 * Il server puo' avere ancora richieste in corso quando il test finisce (per esempio l'upsert lazy di
 * `OrganizationSettings` della pagina Utenti): una riga che arriva dopo la pulizia fa fallire la
 * cancellazione dell'azienda per la chiave esterna. La pulizia e' idempotente: si ripete dopo una
 * breve attesa finche' una passata riesce e un'ultima passata a vuoto conferma che nulla e' rimasto.
 */
async function ripulisciConRiprova() {
  let ultimoErrore: unknown;
  for (let tentativo = 0; tentativo < 6; tentativo++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      await withDb(ripulisci);
      // Passata di conferma: se una richiesta in ritardo ha riscritto qualcosa, qui lo toglie.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await withDb(ripulisci);
      return;
    } catch (errore) {
      ultimoErrore = errore;
    }
  }
  throw ultimoErrore;
}

async function semina(db: Client) {
  await ripulisci(db);
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, 'Azienda inviti', now(), now())`, [ORG]);
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() + interval '14 days', now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${ORG}`, ORG],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [ORG]);
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, 'Owner Inviti', $2, $3, true, now(), now())`,
    [OWNER.id, OWNER.email, await bcrypt.hash(OWNER_PASSWORD, 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${OWNER.id}-profile`, OWNER.id]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, 'owner'::"Role", now(), now())`,
    [`${OWNER.id}-membership`, ORG, OWNER.id],
  );
  // I limiti degli inviti (3 al giorno per indirizzo, 20 all'ora per chi invita) e del login (10 ogni 5
  // minuti per IP) persistono tra un giro e l'altro e tra le spec.
  await db.query(`delete from "RateLimitBucket" where "key" like 'invite:%' or "key" like 'login:%'`);
}

async function accedi(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
}

/** Apre la finestra "Invita per email" nella pagina Utenti e compila nome ed email. */
async function apriInvito(page: Page, persona: { name: string; email: string }) {
  await page.goto("/dashboard/utenti");
  await page.getByRole("button", { name: "Invita per email" }).click();
  const finestra = page.getByRole("dialog");
  await finestra.locator("#invitation-name").fill(persona.name);
  await finestra.locator("#invitation-email").fill(persona.email);
  return finestra;
}

/** Sceglie una voce di un Select Radix: apre il menu e clicca l'opzione. */
async function scegli(page: Page, trigger: ReturnType<Page["locator"]>, opzione: string) {
  await trigger.click();
  await page.getByRole("option", { name: opzione, exact: true }).click();
}

/**
 * Contesti aperti dai test: se un'asserzione fallisce prima dei `close()` in fondo al test, le pagine
 * restano vive e continuano a chiedere cose al server mentre `afterAll` cancella l'azienda. Si chiudono
 * tutti prima della pulizia.
 */
const contestiAperti: BrowserContext[] = [];

async function nuovoContesto(browser: Browser, baseURL: string) {
  const contesto = await browser.newContext({ baseURL });
  contestiAperti.push(contesto);
  return contesto;
}

async function chiudiContesti() {
  const aperti = contestiAperti.splice(0);
  await Promise.all(aperti.map((contesto) => contesto.close().catch(() => undefined)));
}

/** Apre il link in una scheda pulita, sceglie nome e password e arriva al login. */
async function accetta(browser: Browser, baseURL: string, path: string, nome: string) {
  const contesto = await nuovoContesto(browser, baseURL);
  const pagina = await contesto.newPage();
  const risposta = await pagina.goto(path);
  expect(risposta!.headers()["referrer-policy"]).toBe("no-referrer");
  expect(risposta!.headers()["cache-control"]).toContain("no-store");
  await expect(pagina.getByText("Entra in Azienda inviti")).toBeVisible();

  await pagina.getByLabel("Nome").fill(nome);
  await pagina.getByLabel("Password", { exact: true }).fill(INVITEE_PASSWORD);
  await pagina.getByLabel("Conferma la password").fill("diversa-2026!!");
  await pagina.getByRole("button", { name: "Crea l'account" }).click();
  await expect(pagina.locator("p[role=alert]")).toContainText("non coincidono");

  // Dopo l'azione React svuota il modulo: si compilano di nuovo i campi.
  await pagina.getByLabel("Password", { exact: true }).fill(INVITEE_PASSWORD);
  await pagina.getByLabel("Conferma la password").fill(INVITEE_PASSWORD);
  await pagina.getByRole("button", { name: "Crea l'account" }).click();
  await pagina.waitForURL(/\/login\?invitoAccettato=1/);
  await expect(pagina.getByText("Account creato, accedi.")).toBeVisible();
  return { contesto, pagina };
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Inviti per email", () => {
  test.setTimeout(300_000);
  let stub: SmtpStub;
  let dir = "";

  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "e2e-smtp-inviti-"));
    stub = await startSmtpStub({ dir, port: SMTP_PORT });
    await withDb(semina);
  });

  test.afterAll(async () => {
    await chiudiContesti();
    await stub?.close();
    rmSync(dir, { recursive: true, force: true });
    await ripulisciConRiprova();
  });

  test("con SMTP: invito, email, password scelta, login con il ruolo giusto, link a uso singolo", async ({ browser }) => {
    const proprietario = await nuovoContesto(browser, APP_URL);
    const owner = await proprietario.newPage();
    await accedi(owner, OWNER.email, OWNER_PASSWORD);
    await owner.waitForURL(/\/dashboard/);

    const finestra = await apriInvito(owner, WITH_MAIL);
    await scegli(owner, finestra.locator("#invitation-role"), "Admin");
    await scegli(owner, finestra.getByLabel("Permesso: Note", { exact: true }), "Lettura");
    await finestra.getByRole("button", { name: "Invia l'invito" }).click();
    await expect(finestra.getByText(`Abbiamo mandato l'invito a ${WITH_MAIL.email}`)).toBeVisible();
    // Con l'SMTP configurato il link non si mostra a nessuno: arriva solo per email.
    await expect(finestra.getByLabel("Link dell'invito")).toHaveCount(0);
    await finestra.getByRole("button", { name: "Chiudi", exact: true }).click();

    const riga = owner.getByRole("row", { name: new RegExp(WITH_MAIL.email) });
    await expect(riga).toContainText("In attesa");

    const corpo = await waitForEmail(dir, WITH_MAIL.email);
    const link = corpo.match(/https?:\/\/[^\s"<>]*\/invito\/[A-Za-z0-9_-]+/)?.[0];
    expect(link, "link di invito nell'email").toBeTruthy();
    const path = new URL(link!).pathname;

    const { contesto, pagina } = await accetta(browser, APP_URL, path, WITH_MAIL.name);

    // Il primo accesso passa dal login normale, con la password appena scelta.
    await accedi(pagina, WITH_MAIL.email, INVITEE_PASSWORD);
    await pagina.waitForURL(/\/dashboard/);

    const { rows } = await withDb((db) =>
      db.query<{ role: string; module: string; level: string }>(
        `select m."role"::text as role, a."module"::text as module, a."level"::text as level
         from "User" u
         join "Membership" m on m."userId" = u."id" and m."organizationId" = $2
         left join "UserModuleAccess" a on a."membershipId" = m."id"
         where u."email" = $1`,
        [WITH_MAIL.email, ORG],
      ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.role).toBe("admin");
    expect(rows[0]!.module).toBe("notes");
    expect(rows[0]!.level).toBe("read");

    // Il link e' a uso singolo.
    const altro = await nuovoContesto(browser, APP_URL);
    const paginaAltro = await altro.newPage();
    await paginaAltro.goto(path);
    await expect(paginaAltro.getByText("Invito non valido o già usato.")).toBeVisible();
    await expect(paginaAltro.getByText("Chiedi un nuovo invito a chi ti ha invitato.")).toBeVisible();
    await expect(paginaAltro.getByLabel("Password", { exact: true })).toHaveCount(0);

    // Nel pannello dell'owner l'invito risulta accettato.
    await owner.goto("/dashboard/utenti");
    await expect(owner.getByRole("row", { name: new RegExp(WITH_MAIL.email) }).last()).toContainText("Accettato");

    await altro.close();
    await contesto.close();
    await proprietario.close();
  });

  test("un token inventato dice solo che l'invito non e' valido", async ({ page }) => {
    await page.goto("/invito/token-che-non-esiste");
    await expect(page.getByText("Invito non valido o scaduto.")).toBeVisible();
    await expect(page.getByText("Azienda inviti")).toHaveCount(0);
  });

  test("senza SMTP: la finestra mostra il link una volta sola e il link funziona", async ({ browser }) => {
    const proprietario = await nuovoContesto(browser, NO_SMTP_URL);
    const owner = await proprietario.newPage();
    await accedi(owner, OWNER.email, OWNER_PASSWORD);
    await owner.waitForURL(/\/dashboard/);

    const finestra = await apriInvito(owner, WITHOUT_MAIL);
    await finestra.getByRole("button", { name: "Invia l'invito" }).click();
    const campo = finestra.getByLabel("Link dell'invito");
    await expect(campo).toBeVisible();
    await expect(finestra.getByText(/L'invio delle email non è ancora attivo/)).toBeVisible();
    await expect(finestra.getByText(/Non sarà più visibile/)).toBeVisible();
    await expect(finestra.getByRole("button", { name: "Copia link" })).toBeVisible();
    const link = await campo.inputValue();
    expect(link).toMatch(/\/invito\/[A-Za-z0-9_-]{43}$/);
    await finestra.getByRole("button", { name: "Chiudi", exact: true }).click();

    // Nessuna email per questo indirizzo, e il link non e' piu' da nessuna parte nella pagina.
    expect(emailsTo(dir, WITHOUT_MAIL.email)).toHaveLength(0);
    await owner.reload();
    await expect(owner.getByRole("row", { name: new RegExp(WITHOUT_MAIL.email) })).toContainText("In attesa");
    await expect(owner.getByRole("row", { name: new RegExp(WITHOUT_MAIL.email) })).toContainText(
      "l'invio delle email non è attivo",
    );
    expect(await owner.content()).not.toContain(new URL(link).pathname);

    const { contesto, pagina } = await accetta(browser, NO_SMTP_URL, new URL(link).pathname, WITHOUT_MAIL.name);
    await accedi(pagina, WITHOUT_MAIL.email, INVITEE_PASSWORD);
    await pagina.waitForURL(/\/dashboard/);

    await contesto.close();
    await proprietario.close();
  });
});
