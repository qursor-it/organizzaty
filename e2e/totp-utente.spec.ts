import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type Page } from "@playwright/test";
import { emailsTo, waitForEmail } from "./mail-helpers";
import { E2E_PLATFORM_ADMIN as ADMIN, removePlatformAdmin, removeTestData, seedPlatformAdmin } from "./seed";
import { startSmtpStub, type SmtpStub } from "./smtp-stub";
import { codeFor } from "./totp-code";

/**
 * Codice a due passaggi facoltativo per tutti: un utente normale lo attiva dal Profilo, esce, rientra
 * con il codice, esce, rientra con un codice di recupero e lo disattiva con un altro; poi un
 * amministratore della piattaforma azzera dal pannello il codice di un secondo utente.
 */

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);
const ORG = cuid("e2etotputenteorg");
const ORG_NAME = "Azienda TOTP Utente E2E";
const UTENTE = { id: cuid("e2etotputente"), email: "e2e-totp-utente@qursor.local", password: "e2e-totp-utente-2026!" };
const COLLEGA = { id: cuid("e2etotpcollega"), email: "e2e-totp-collega@qursor.local", password: "e2e-totp-collega-2026!" };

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
  await removeTestData(db, [ORG], [UTENTE.id, COLLEGA.id]);
  await removePlatformAdmin(db);
}

async function nuovoUtente(db: Client, u: typeof UTENTE, nome: string, ruolo: "owner" | "member") {
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, $2, $3, $4, true, now(), now())`,
    [u.id, nome, u.email, await bcrypt.hash(u.password, 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${u.id}-profile`, u.id]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, $4::"Role", now(), now())`,
    [`${u.id}-membership`, ORG, u.id, ruolo],
  );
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
  await nuovoUtente(db, UTENTE, "Utente TOTP E2E", "owner");
  await nuovoUtente(db, COLLEGA, "Collega TOTP E2E", "member");
  await seedPlatformAdmin(db);
  await db.query(
    `delete from "RateLimitBucket" where "key" like 'totp:%' or "key" like 'login:%' or "key" like 'mfa-ticket:%' or "key" like 'platform:%'`,
  );
}

async function accedi(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
}

/** Attiva il codice dal Profilo, come farebbe la persona: ritorna il segreto e i codici di recupero. */
async function attivaDalProfilo(page: Page): Promise<{ secret: string; recoveryCodes: string[] }> {
  await page.goto("/dashboard/profilo#sicurezza");
  await page.getByRole("button", { name: "Attiva", exact: true }).click();
  const secret = (await page.getByTestId("totp-secret").innerText()).trim();
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await page.getByLabel("Codice", { exact: true }).fill(codeFor(secret, 0));
  await page.getByRole("button", { name: "Conferma" }).click();
  const list = page.getByRole("list", { name: "Codici di recupero" });
  await expect(list.getByRole("listitem")).toHaveCount(10);
  const recoveryCodes = await list.getByRole("listitem").allInnerTexts();
  await page.getByRole("button", { name: "Ho salvato i codici" }).click();
  await expect(page.getByText(/Attivo dal/)).toBeVisible();
  return { secret, recoveryCodes };
}

async function totpRows(userId: string): Promise<number> {
  const { rows } = await withDb((db) => db.query<{ n: string }>(`select count(*) as n from "UserTotp" where "userId" = $1`, [userId]));
  return Number(rows[0]!.n);
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Codice a due passaggi facoltativo", () => {
  test.setTimeout(240_000);
  let stub: SmtpStub;
  let dir = "";
  let utente: { secret: string; recoveryCodes: string[] };

  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "e2e-smtp-totp-utente-"));
    stub = await startSmtpStub({ dir, port: SMTP_PORT });
    await withDb(semina);
  });
  test.afterAll(async () => {
    await stub?.close();
    rmSync(dir, { recursive: true, force: true });
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 500));
      await withDb(ripulisci);
    }
  });

  test("l'utente attiva il codice dal Profilo e resta collegato", async ({ page }) => {
    await accedi(page, UTENTE.email, UTENTE.password);
    await page.waitForURL(/\/dashboard/);
    utente = await attivaDalProfilo(page);
    // L'attivazione non chiude la sessione: la prova e' che la pagina del Profilo mostra la card.
    await page.goto("/dashboard/profilo#sicurezza");
    await expect(page.getByText(/Codici di recupero non usati: 10/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Disattiva" })).toBeVisible();
    const mail = await waitForEmail(dir, UTENTE.email);
    expect(mail).toMatch(/attivato/i);
  });

  test("esce e rientra con il codice dell'app", async ({ page }) => {
    await accedi(page, UTENTE.email, UTENTE.password);
    await expect(page).toHaveURL(/\/login\/codice$/);
    expect(await (await page.request.get("/api/auth/session")).json()).toBeNull();
    // Il passo dell'attivazione e' speso: il successivo e' accettato dalla finestra.
    await page.getByLabel("Codice").fill(codeFor(utente.secret, 1));
    await page.getByRole("button", { name: "Continua" }).click();
    await page.waitForURL(/\/dashboard/);
  });

  test("esce e rientra con un codice di recupero, poi disattiva con un altro", async ({ page }) => {
    await accedi(page, UTENTE.email, UTENTE.password);
    await page.getByRole("link", { name: "Usa un codice di recupero" }).click();
    await page.getByLabel("Codice di recupero").fill(utente.recoveryCodes[0]!);
    await page.getByRole("button", { name: "Continua" }).click();
    await page.waitForURL(/\/dashboard/);

    await page.goto("/dashboard/profilo#sicurezza");
    await page.getByRole("button", { name: "Disattiva", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Codice dell'app o codice di recupero").fill(utente.recoveryCodes[1]!);
    await dialog.getByRole("button", { name: "Disattiva", exact: true }).click();
    // Tutte le sessioni sono chiuse, anche questa: si torna al login, con il messaggio.
    await page.waitForURL(/\/login\?totpDisattivato=1/);
    await expect(page.getByText("Codice a due passaggi disattivato. Entra con la password.")).toBeVisible();
    expect(await totpRows(UTENTE.id)).toBe(0);
  });

  test("dopo la disattivazione basta la password, e l'avviso e il registro ci sono", async ({ page }) => {
    await accedi(page, UTENTE.email, UTENTE.password);
    await page.waitForURL(/\/dashboard/);
    await expect(async () => {
      expect(emailsTo(dir, UTENTE.email).some((m) => /disattivato/i.test(m))).toBe(true);
    }).toPass({ timeout: 30_000, intervals: [500] });
    const { rows } = await withDb((db) =>
      db.query<{ action: string }>(`select "action" from "AuditLog" where "organizationId" = $1 and "userId" = $2 order by "createdAt"`, [ORG, UTENTE.id]),
    );
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["totp.enabled", "totp.disabled"]));
  });

  test("l'amministratore azzera dal pannello il codice del collega, che rientra con la sola password", async ({ browser }) => {
    // Il collega attiva il suo codice e tiene la sessione aperta.
    const colleaCtx = await browser.newContext();
    const collega = await colleaCtx.newPage();
    await accedi(collega, COLLEGA.email, COLLEGA.password);
    await collega.waitForURL(/\/dashboard/);
    await attivaDalProfilo(collega);

    // L'amministratore entra con il suo TOTP (primo accesso: attivazione).
    const adminCtx = await browser.newContext();
    const admin = await adminCtx.newPage();
    await accedi(admin, ADMIN.email, ADMIN.password);
    await expect(admin).toHaveURL(/\/login\/configura-totp$/);
    const secret = (await admin.locator("span.font-mono").innerText()).trim();
    await admin.getByLabel("Codice").fill(codeFor(secret, 0));
    await admin.getByRole("button", { name: "Conferma" }).click();
    await expect(admin.getByRole("list", { name: "Codici di recupero" }).getByRole("listitem")).toHaveCount(10);
    await admin.getByRole("button", { name: "Li ho salvati" }).click();
    await admin.waitForURL(/\/dashboard/);

    await admin.goto(`/piattaforma/aziende/${ORG}`);
    await expect(admin.getByRole("heading", { name: "Codice a due passaggi", exact: true })).toBeVisible();
    // L'utente che ha disattivato non c'e', il collega si. Prima la riga del collega: a tabella non
    // ancora disegnata anche "0 righe" sarebbe vero.
    const riga = admin.getByRole("row", { name: new RegExp(COLLEGA.email) });
    await expect(riga).toHaveCount(1);
    await expect(admin.getByRole("row", { name: new RegExp(UTENTE.email) })).toHaveCount(0);
    await riga.getByRole("button", { name: "Azzera" }).click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByLabel("Motivo (almeno 10 caratteri)").fill("Ha perso telefono e codici di recupero");
    await dialog.getByRole("button", { name: "Azzera", exact: true }).click();
    // Finche' il dialogo e' aperto il resto della pagina e' aria-hidden: solo a dialogo chiuso "0 righe" vale.
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    await expect(admin.getByRole("row", { name: new RegExp(COLLEGA.email) })).toHaveCount(0, { timeout: 15_000 });

    expect(await totpRows(COLLEGA.id)).toBe(0);
    await expect(async () => {
      const piattaforma = await withDb((db) =>
        db.query<{ reason: string }>(`select "reason" from "PlatformAuditLog" where "action" = 'totp.reset' and "entityId" = $1`, [COLLEGA.id]),
      );
      expect(piattaforma.rows).toEqual([{ reason: "Ha perso telefono e codici di recupero" }]);
    }).toPass({ timeout: 30_000, intervals: [500] });
    // Il registro dell'azienda si scrive dopo il commit: puo' arrivare con un po' di ritardo.
    await expect(async () => {
      const azienda = await withDb((db) =>
        db.query<{ userId: string | null; operatorName: string }>(
          `select "userId", "after"->>'operatorName' as "operatorName" from "AuditLog" where "organizationId" = $1 and "action" = 'totp.reset' and "entityId" = $2`,
          [ORG, COLLEGA.id],
        ),
      );
      expect(azienda.rows).toEqual([{ userId: null, operatorName: "Amministratore E2E" }]);
    }).toPass({ timeout: 30_000, intervals: [500] });

    await expect(async () => {
      expect(emailsTo(dir, COLLEGA.email).some((m) => /azzerato dal supporto/i.test(m))).toBe(true);
    }).toPass({ timeout: 30_000, intervals: [500] });

    // La sessione che il collega teneva aperta e' chiusa; con la sola password rientra.
    await collega.goto("/dashboard");
    await expect(collega).toHaveURL(/\/login/);
    await accedi(collega, COLLEGA.email, COLLEGA.password);
    await collega.waitForURL(/\/dashboard/);
    await colleaCtx.close();
    await adminCtx.close();
  });
});
