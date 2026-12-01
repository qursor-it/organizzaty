import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { emailsTo, waitForEmail } from "./mail-helpers";
import { E2E_PLATFORM_ADMIN as ADMIN, removePlatformAdmin, removeTestData, seedPlatformAdmin } from "./seed";
import { startSmtpStub, type SmtpStub } from "./smtp-stub";
import { codeFor } from "./totp-code";

/**
 * Pannello della piattaforma (B5a, task 12a): 404 per chi non e' un amministratore con il secondo
 * passo, attivazione del TOTP dell'amministratore, elenco, ricerca, scheda, cambio fascia, proroga,
 * sospensione (con la pagina di blocco del cliente), riattivazione, creazione di un'azienda con il
 * suo owner (email nello stub SMTP, accettazione, login, isolamento), rinvio dell'invito, pagina
 * Sicurezza e righe nel registro di piattaforma.
 */

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);
const ORG = cuid("e2epiattaformaorg");
const ORG_NAME = "Azienda Piattaforma E2E";
const OWNER = { id: cuid("e2epiattaformaowner"), email: "e2e-piattaforma-owner@qursor.local", password: "e2e-piattaforma-owner-2026!" };
const NEW_ORG_NAME = "Nuova Azienda Piattaforma E2E";
const NEW_OWNER = { name: "Nina Nuova Owner", email: "e2e-piattaforma-nuova@qursor.local", password: "scelta-dalla-nuova-owner-2026!" };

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

/** Azienda di prova, nuova azienda (se il test di creazione e' arrivato a farla) e amministratore. */
async function ripulisci(db: Client) {
  const nuove = await db.query<{ id: string }>(`select "id" from "Organization" where "name" = $1`, [NEW_ORG_NAME]);
  const utenti = await db.query<{ id: string }>(`select "id" from "User" where "email" = $1`, [NEW_OWNER.email]);
  await removeTestData(db, [ORG, ...nuove.rows.map((r) => r.id)], [OWNER.id, ...utenti.rows.map((r) => r.id)]);
  await removePlatformAdmin(db);
}

async function semina(db: Client) {
  await ripulisci(db);
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, $2, now(), now())`, [ORG, ORG_NAME]);
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() + interval '14 days', now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${ORG}`, ORG],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [ORG]);
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, 'Owner Piattaforma', $2, $3, true, now(), now())`,
    [OWNER.id, OWNER.email, await bcrypt.hash(OWNER.password, 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${OWNER.id}-profile`, OWNER.id]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, 'owner'::"Role", now(), now())`,
    [`${OWNER.id}-membership`, ORG, OWNER.id],
  );
  await seedPlatformAdmin(db);
  await db.query(
    `delete from "RateLimitBucket" where "key" like 'totp:%' or "key" like 'login:%' or "key" like 'mfa-ticket:%' or "key" like 'platform:%' or "key" like 'invite:%'`,
  );
}

async function accedi(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
}

/** Il form di un'azione della scheda, riconosciuto dal titolo. */
function pannello(page: Page, titolo: string) {
  return page.locator("form", { has: page.getByRole("heading", { name: titolo, exact: true }) });
}

async function auditActions(organizationId: string): Promise<string[]> {
  const { rows } = await withDb((db) =>
    db.query<{ action: string }>(`select "action" from "PlatformAuditLog" where "organizationId" = $1 order by "createdAt"`, [organizationId]),
  );
  return rows.map((r) => r.action);
}

async function statoSalvato(organizationId: string): Promise<string> {
  const { rows } = await withDb((db) => db.query<{ status: string }>(`select "status" from "Subscription" where "organizationId" = $1`, [organizationId]));
  return rows[0]!.status;
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Pannello della piattaforma", () => {
  test.setTimeout(240_000);
  let stub: SmtpStub;
  let dir = "";
  let secret = "";
  let adminContext: BrowserContext;
  let admin: Page;
  let newOrgId = "";

  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "e2e-smtp-piattaforma-"));
    stub = await startSmtpStub({ dir, port: SMTP_PORT });
    await withDb(semina);
  });
  test.afterAll(async () => {
    await adminContext?.close();
    await stub?.close();
    rmSync(dir, { recursive: true, force: true });
    // Il server puo' avere ancora una richiesta in corso: pulizia ripetuta.
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 500));
      await withDb(ripulisci);
    }
  });

  test("un utente normale: /piattaforma risponde 404", async ({ page }) => {
    await accedi(page, OWNER.email, OWNER.password);
    await page.waitForURL(/\/dashboard/);
    expect((await page.goto("/piattaforma"))!.status()).toBe(404);
    expect((await page.goto("/piattaforma/registro"))!.status()).toBe(404);
  });

  test("amministratore senza il secondo passo: 404, poi attiva il TOTP ed entra", async ({ browser }) => {
    adminContext = await browser.newContext();
    admin = await adminContext.newPage();
    await accedi(admin, ADMIN.email, ADMIN.password);
    await expect(admin).toHaveURL(/\/login\/configura-totp$/);
    // Con la sola password non c'e' sessione: il pannello non rivela di esistere.
    expect((await admin.goto("/piattaforma"))!.status()).toBe(404);

    await admin.goto("/login/configura-totp");
    secret = (await admin.locator("span.font-mono").innerText()).trim();
    expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
    await admin.getByLabel("Codice").fill(codeFor(secret, 0));
    await admin.getByRole("button", { name: "Conferma" }).click();
    await expect(admin.getByRole("list", { name: "Codici di recupero" }).getByRole("listitem")).toHaveCount(10);
    await admin.getByRole("button", { name: "Li ho salvati" }).click();
    await admin.waitForURL(/\/dashboard/);

    expect((await admin.goto("/piattaforma"))!.status()).toBe(200);
    await expect(admin.getByRole("heading", { name: "Aziende", exact: true })).toBeVisible();
  });

  test("elenco, ricerca e scheda dell'azienda", async () => {
    await admin.goto("/piattaforma");
    await admin.getByLabel("Cerca").fill(ORG_NAME);
    await admin.getByRole("button", { name: "Filtra" }).click();
    const riga = admin.getByRole("row", { name: new RegExp(ORG_NAME) });
    await expect(riga).toHaveCount(1);
    await expect(riga).toContainText(OWNER.email);
    await expect(riga).toContainText("In prova");

    await admin.getByLabel("Cerca").fill("nessuna-azienda-con-questo-nome-xyz");
    await admin.getByRole("button", { name: "Filtra" }).click();
    await expect(admin.getByText("Nessuna azienda corrisponde ai filtri.")).toBeVisible();

    await admin.goto(`/piattaforma/aziende/${ORG}`);
    await expect(admin.getByRole("heading", { name: ORG_NAME })).toBeVisible();
    await expect(admin.getByText(OWNER.email)).toBeVisible();
    await expect(admin.getByRole("heading", { name: "Azioni", exact: true })).toBeVisible();
  });

  test("cambio fascia: la scheda la mostra, con la riga nel registro", async () => {
    const altra = await withDb((db) => db.query<{ key: string; name: string }>(`select "key", "name" from "Plan" where "key" <> 'team' order by "key" limit 1`));
    test.skip(altra.rows.length === 0, "serve una seconda fascia");
    const { key, name } = altra.rows[0]!;

    await admin.goto(`/piattaforma/aziende/${ORG}`);
    const form = pannello(admin, "Cambia fascia");
    await form.locator("select[name=planKey]").selectOption(key);
    await form.getByRole("button", { name: "Cambia fascia" }).click();
    await expect(async () => {
      const { rows } = await withDb((db) =>
        db.query<{ key: string }>(`select p."key" from "Subscription" s join "Plan" p on p."id" = s."planId" where s."organizationId" = $1`, [ORG]),
      );
      expect(rows[0]!.key).toBe(key);
    }).toPass({ timeout: 15_000 });

    await admin.reload();
    await expect(admin.locator("dt", { hasText: /^Fascia$/ }).locator("xpath=following-sibling::dd")).toHaveText(name);
    expect(await auditActions(ORG)).toContain("subscription.plan_changed");
  });

  test("proroga della prova con il motivo", async () => {
    const leggi = () => withDb((db) => db.query<{ t: Date }>(`select "trialEndsAt" as t from "Subscription" where "organizationId" = $1`, [ORG]));
    const prima = await leggi();
    await admin.goto(`/piattaforma/aziende/${ORG}`);
    const form = pannello(admin, "Proroga la prova");
    await form.getByLabel("Giorni (da 1 a 60)").fill("10");
    await form.getByLabel("Motivo (almeno 10 caratteri)").fill("Richiesta del cliente per la prova");
    await form.getByRole("button", { name: "Proroga" }).click();
    await expect(async () => {
      const dopo = await leggi();
      expect(dopo.rows[0]!.t.getTime()).toBeGreaterThan(prima.rows[0]!.t.getTime() + 9 * 86_400_000);
    }).toPass({ timeout: 15_000 });
    expect(await auditActions(ORG)).toContain("subscription.trial_extended");
  });

  test("sospensione con il nome riscritto, pagina di blocco del cliente, riattivazione", async ({ browser }) => {
    await admin.goto(`/piattaforma/aziende/${ORG}`);
    admin.on("dialog", (d) => void d.accept());
    const form = pannello(admin, "Sospendi l'azienda");
    await form.getByLabel("Motivo (almeno 10 caratteri)").fill("Fattura non pagata da tre mesi");

    // Nome sbagliato: rifiutato, l'azienda resta com'e'.
    await form.getByLabel(/Riscrivi il nome/).fill("Un altro nome");
    await form.getByRole("button", { name: "Sospendi" }).click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Sospendi" }).click();
    await expect(form.locator("p.text-destructive")).toBeVisible();
    expect(await statoSalvato(ORG)).not.toBe("suspended");

    // Dopo l'azione React svuota il modulo: si compila di nuovo.
    await form.getByLabel("Motivo (almeno 10 caratteri)").fill("Fattura non pagata da tre mesi");
    await form.getByLabel(/Riscrivi il nome/).fill(ORG_NAME);
    await form.getByRole("button", { name: "Sospendi" }).click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Sospendi" }).click();
    await expect(async () => {
      expect(await statoSalvato(ORG)).toBe("suspended");
    }).toPass({ timeout: 15_000 });

    const cliente = await browser.newContext();
    const page = await cliente.newPage();
    await accedi(page, OWNER.email, OWNER.password);
    await page.waitForURL(/\/dashboard\/bloccato/);
    await expect(page.getByText("L'azienda è stata sospesa.")).toBeVisible();

    await admin.goto(`/piattaforma/aziende/${ORG}`);
    const riattiva = pannello(admin, "Riattiva l'azienda");
    await riattiva.getByLabel("Motivo (almeno 10 caratteri)").fill("Pagamento arrivato oggi");
    await riattiva.getByRole("button", { name: "Riattiva" }).click();
    await expect(async () => {
      expect(await statoSalvato(ORG)).not.toBe("suspended");
    }).toPass({ timeout: 15_000 });

    // Lo stato del cliente sta in cache per qualche secondo: si riprova.
    await expect(async () => {
      await page.goto("/dashboard");
      await expect(page).not.toHaveURL(/\/dashboard\/bloccato/);
    }).toPass({ timeout: 40_000, intervals: [2_000] });
    await cliente.close();

    const azioni = await auditActions(ORG);
    expect(azioni).toContain("subscription.suspended");
    expect(azioni).toContain("subscription.reactivated");
  });

  test("nuova azienda con il suo owner: email, riquadro dell'invito, accettazione, isolamento", async ({ browser }) => {
    await admin.goto("/piattaforma/aziende/nuova");
    await admin.getByLabel("Nome dell'azienda").fill(NEW_ORG_NAME);
    await admin.getByLabel("Nome del primo owner").fill(NEW_OWNER.name);
    await admin.getByLabel("Email del primo owner").fill(NEW_OWNER.email);
    await admin.getByRole("button", { name: "Crea l'azienda e invita l'owner" }).click();
    await expect(admin.getByText("Azienda creata.")).toBeVisible();
    await expect(admin.getByText("L'email d'invito e' partita.")).toBeVisible();
    await admin.getByRole("link", { name: "Apri la scheda dell'azienda" }).click();
    await admin.waitForURL(/\/piattaforma\/aziende\/(?!nuova$)[^/]+$/);
    newOrgId = new URL(admin.url()).pathname.split("/").pop()!;

    // Il riquadro dell'invito dell'owner: l'invito e' in attesa e si puo' rinviare.
    await expect(admin.getByRole("heading", { name: "Invito dell'owner" })).toBeVisible();
    await expect(admin.getByText(NEW_OWNER.email).first()).toBeVisible();
    await expect(admin.getByText("In attesa", { exact: true })).toBeVisible();
    await waitForEmail(dir, NEW_OWNER.email);
    await admin.getByRole("button", { name: "Rinvia" }).click();
    await expect(async () => {
      expect(emailsTo(dir, NEW_OWNER.email).length).toBeGreaterThanOrEqual(2);
    }).toPass({ timeout: 30_000, intervals: [500] });

    // Il rinvio emette un token nuovo: vale l'ultima email.
    const corpo = await waitForEmail(dir, NEW_OWNER.email);
    const link = corpo.match(/https?:\/\/[^\s"<>]*\/invito\/[A-Za-z0-9_-]+/)?.[0];
    expect(link, "link di invito nell'email").toBeTruthy();

    const contesto = await browser.newContext();
    const owner = await contesto.newPage();
    await owner.goto(new URL(link!).pathname);
    await expect(owner.getByText(`Entra in ${NEW_ORG_NAME}`)).toBeVisible();
    await owner.getByLabel("Nome").fill(NEW_OWNER.name);
    await owner.getByLabel("Password", { exact: true }).fill(NEW_OWNER.password);
    await owner.getByLabel("Conferma la password").fill(NEW_OWNER.password);
    await owner.getByRole("button", { name: "Crea l'account" }).click();
    await owner.waitForURL(/\/login\?invitoAccettato=1/);

    await accedi(owner, NEW_OWNER.email, NEW_OWNER.password);
    await owner.waitForURL(/\/dashboard/);

    // Vede la sua azienda e non quella di Qursor.
    const { rows } = await withDb((db) =>
      db.query<{ orgId: string; role: string }>(
        `select m."organizationId" as "orgId", m."role"::text as role from "Membership" m join "User" u on u."id" = m."userId" where u."email" = $1`,
        [NEW_OWNER.email],
      ),
    );
    expect(rows).toEqual([{ orgId: newOrgId, role: "owner" }]);
    const clienti = await owner.goto("/dashboard/clienti");
    expect(clienti!.status()).toBeLessThan(400);
    await expect(owner.getByText("Cliente E2E Srl")).toHaveCount(0);
    await contesto.close();

    const azioni = await auditActions(newOrgId);
    expect(azioni).toEqual(expect.arrayContaining(["organization.created", "invitation.issued", "invitation.resent"]));
  });

  test("fasce e impostazioni: il salvataggio da /piattaforma/piani cambia i valori", async () => {
    const piano = await withDb((db) => db.query(`select * from "Plan" where "key" = 'team'`));
    const impostazioni = await withDb((db) => db.query(`select * from "PlatformSettings" limit 1`));
    test.skip(piano.rows.length === 0 || impostazioni.rows.length === 0, "servono la fascia team e le impostazioni");
    const p = piano.rows[0]!;
    const i = impostazioni.rows[0]!;
    try {
      await admin.goto("/piattaforma/piani");
      const fascia = admin.locator("form", { has: admin.locator("span.font-mono", { hasText: /^team$/ }) });
      await fascia.getByLabel("Prezzo (euro al mese)").fill("12,50");
      await fascia.getByLabel("Spazio (GB)").fill("5");
      await fascia.getByLabel("Motivo (almeno 10 caratteri)").fill("Prova del salvataggio delle fasce");
      await fascia.getByRole("button", { name: "Salva la fascia" }).click();
      await expect(admin.getByText("Fascia salvata")).toBeVisible({ timeout: 15_000 });
      const salvata = await withDb((db) => db.query(`select "priceCents", "storageLimitBytes" from "Plan" where "key" = 'team'`));
      expect(salvata.rows[0]).toMatchObject({ priceCents: 1250, storageLimitBytes: String(5 * 1024 ** 3) });

      const form = admin.locator("form", { has: admin.getByRole("button", { name: "Salva le impostazioni" }) });
      await form.getByLabel("Giorni di prova").fill("21");
      await form.getByLabel("Motivo (almeno 10 caratteri)").fill("Prova del salvataggio delle impostazioni");
      await form.getByRole("button", { name: "Salva le impostazioni" }).click();
      await expect(admin.getByText("Impostazioni salvate")).toBeVisible({ timeout: 15_000 });
      const letta = await withDb((db) => db.query(`select "trialDays" from "PlatformSettings" where "id" = $1`, [i.id]));
      expect(letta.rows[0]).toMatchObject({ trialDays: 21 });
    } finally {
      await withDb(async (db) => {
        await db.query(
          `update "Plan" set "name" = $2, "priceCents" = $3, "storageLimitBytes" = $4, "userLimit" = $5, "modules" = $6, "allModules" = $7, "provisional" = $8 where "id" = $1`,
          [p.id, p.name, p.priceCents, p.storageLimitBytes, p.userLimit, p.modules, p.allModules, p.provisional],
        );
        await db.query(
          `update "PlatformSettings" set "trialDays" = $2, "lockedDeleteDays" = $3, "defaultPlanKey" = $4 where "id" = $1`,
          [i.id, i.trialDays, i.lockedDeleteDays, i.defaultPlanKey],
        );
      });
    }
  });

  test("pagina Sicurezza: rigenera i codici di recupero", async () => {
    await admin.goto("/piattaforma/sicurezza");
    await expect(admin.getByText("Codici di recupero non usati: 10.")).toBeVisible();
    await admin.getByLabel("Codice dell'app di autenticazione").fill(codeFor(secret, 1));
    await admin.getByRole("button", { name: "Rigenera i codici di recupero" }).click();
    await expect(admin.getByRole("list", { name: "Codici di recupero" }).getByRole("listitem")).toHaveCount(10);
  });

  test("il registro mostra le operazioni dell'amministratore", async () => {
    await admin.goto("/piattaforma/registro");
    await expect(admin.getByRole("cell", { name: "Azienda sospesa" }).first()).toBeVisible();
    await expect(admin.getByRole("cell", { name: "Azienda creata" }).first()).toBeVisible();
    await expect(admin.getByRole("cell", { name: ADMIN.email }).first()).toBeVisible();
  });
});
