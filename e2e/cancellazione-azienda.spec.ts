import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { startSmtpStub, type SmtpStub } from "./smtp-stub";
import { E2E_DELETION_GRACE_DAYS, restoreDeletionSettingsIfDirty } from "./seed";

/**
 * Cancellazione dell'azienda (multi-azienda, fase C2, task 18b), con lo stub SMTP. Gira sul terzo server
 * dell'app (playwright.config.ts, 127.0.0.1:E2E_REGISTRATION_PORT): ha un APP_URL https con un nome pubblico,
 * che la cancellazione richiede insieme alla posta (`deletionNoticesReady`).
 *
 * Azienda dedicata `e2e-cancellazione` (mai default-organization) con un owner e un member. Le impostazioni di
 * piattaforma (esecuzione accesa, accensione nel passato, 31 giorni) tornano com'erano a fine spec e, se la
 * corsa e' interrotta, nel globalTeardown.
 *
 * Percorso: l'owner chiede dalle Impostazioni, vede `/bloccato` con la data, prepara e scarica l'esportazione,
 * annulla; richiede di nuovo; il member vede lo stato e la scheda per uscire (senza "Annulla"); si forza la
 * scadenza e l'avviso finale nel database, il cron (rotta con il segreto) cancella in uno o piu' giri, il login
 * dell'owner non entra piu'.
 */

const BASE = `http://127.0.0.1:${process.env.E2E_REGISTRATION_PORT ?? "3200"}`;
const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");
const PASSWORD = "e2e-cancellazione-2026!";
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);

const ORG = cuid("e2ecancellazioneorg");
const ORG_NAME = "Azienda cancellazione E2E";
const OWNER = { id: cuid("e2ecancellazioneowner"), email: "e2e-cancellazione-owner@qursor.local", role: "owner" as const };
const MEMBER = { id: cuid("e2ecancellazionemember"), email: "e2e-cancellazione-member@qursor.local", role: "member" as const };
type Persona = { id: string; email: string; role: "owner" | "member" };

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

/** Toglie tutto cio' che l'azienda di prova e i suoi utenti hanno nel database (anche se la cancellazione ha gia' tolto parte delle righe). */
async function ripulisci(db: Client) {
  const userIds = [OWNER.id, MEMBER.id];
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

async function semina(db: Client) {
  await ripulisci(db);
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, $2, now(), now())`, [ORG, ORG_NAME]);
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "storageLimitBytesOverride", "userLimitOverride", "createdAt", "updatedAt")
     select $1, $2, p."id", 'active', -1, -1, now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${ORG}`, ORG],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [ORG]);
  const hash = await bcrypt.hash(PASSWORD, 4);
  for (const p of [OWNER, MEMBER] as Persona[]) {
    await db.query(
      `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, $2, $3, $4, true, now(), now())`,
      [p.id, `Utente ${p.role}`, p.email, hash],
    );
    await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${p.id}-profile`, p.id]);
    await db.query(
      `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, $4::"Role", now(), now())`,
      [`${p.id}-membership`, ORG, p.id, p.role],
    );
  }
  await db.query(`insert into "Client" ("id", "organizationId", "name", "createdAt", "updatedAt") values ($1, $2, 'Cliente da cancellare', now(), now())`, [
    `${ORG}-cliente`,
    ORG,
  ]);
}

async function accedi(browser: Browser, persona: Persona): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: BASE });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(persona.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
  await page.waitForURL(/\/dashboard/);
  return { context, page };
}

/** Segreto della rotta del cron: `CRON_SECRET` oppure l'hash derivato da AUTH_SECRET (src/modules/subscriptions/cron-secret.ts). */
function cronSecret(): string {
  const dedicated = process.env.CRON_SECRET?.trim();
  if (dedicated) return dedicated;
  const auth = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!auth?.trim()) throw new Error("Ne' CRON_SECRET ne' AUTH_SECRET impostati: il cron non si puo' chiamare.");
  return createHash("sha256").update(`cron:${auth}`).digest("hex");
}

async function deletionRow() {
  return withDb(async (db) => {
    const { rows } = await db.query<{ state: string; scheduledFor: Date }>(
      `select "state", "scheduledFor" from "OrganizationDeletion" where "organizationId" = $1`,
      [ORG],
    );
    return rows[0] ?? null;
  });
}

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } });

test.describe.serial("Cancellazione dell'azienda", () => {
  test.setTimeout(240_000);
  let stub: SmtpStub;
  let dir = "";
  let snapshot: { deletionGraceDays: number; deletionRunEnabled: boolean; deletionRunEnabledSince: Date | null } | undefined;
  let owner: { context: BrowserContext; page: Page };
  let member: { context: BrowserContext; page: Page };

  /** Chiede la cancellazione dalle Impostazioni: la pagina e' interattiva solo a idratazione avvenuta, si ripete finche' non porta a /bloccato. */
  async function chiediDalleImpostazioni(page: Page) {
    await page.goto("/dashboard/impostazioni#avanzate");
    await expect(page.getByText(`Scrivi il nome dell'azienda: ${ORG_NAME}`)).toBeVisible();
    await expect(async () => {
      await page.getByLabel(/Scrivi il nome dell'azienda/).fill(ORG_NAME);
      await page.getByLabel("La tua password").fill(PASSWORD);
      await page.getByRole("button", { name: "Cancella l'azienda" }).click();
      await expect(page).toHaveURL(/\/bloccato/, { timeout: 5_000 });
    }).toPass({ timeout: 45_000 });
  }

  test.beforeAll(async ({ browser }) => {
    dir = mkdtempSync(join(tmpdir(), "e2e-smtp-cancellazione-"));
    stub = await startSmtpStub({ dir, port: SMTP_PORT });
    snapshot = await withDb(async (db) => {
      // Una corsa uccisa puo' aver lasciato le impostazioni di prova: si riparte dalla base nota.
      await restoreDeletionSettingsIfDirty(db);
      const saved = (
        await db.query(`select "deletionGraceDays", "deletionRunEnabled", "deletionRunEnabledSince" from "PlatformSettings" where "id" = 'platform'`)
      ).rows[0];
      if (!saved) throw new Error("Riga PlatformSettings mancante");
      await db.query(
        `update "PlatformSettings" set "deletionRunEnabled" = true, "deletionRunEnabledSince" = now() - interval '10 days',
           "deletionGraceDays" = $1, "updatedAt" = now() where "id" = 'platform'`,
        [E2E_DELETION_GRACE_DAYS],
      );
      await semina(db);
      await db.query(`delete from "RateLimitBucket" where "key" like 'login:%'`);
      return saved;
    });
    owner = await accedi(browser, OWNER);
    member = await accedi(browser, MEMBER);
  });

  test.afterAll(async () => {
    await owner?.context.close();
    await member?.context.close();
    await stub?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
    await withDb(async (db) => {
      try {
        await ripulisci(db);
        await db.query(`delete from "OrganizationDeletion" where "organizationId" = $1`, [ORG]);
      } finally {
        const s = snapshot;
        await db.query(
          `update "PlatformSettings" set "deletionGraceDays" = $1, "deletionRunEnabled" = $2, "deletionRunEnabledSince" = $3, "updatedAt" = now() where "id" = 'platform'`,
          [s?.deletionGraceDays ?? 30, s?.deletionRunEnabled ?? false, s?.deletionRunEnabledSince ?? null],
        );
      }
    });
  });

  test("1. l'owner chiede la cancellazione, vede /bloccato con la data, scarica l'esportazione e annulla", async () => {
    const page = owner.page;
    await chiediDalleImpostazioni(page);
    await expect(page.getByText("In cancellazione")).toBeVisible();
    await expect(page.getByText(/L'azienda verrà cancellata il \d{1,2} \p{L}+ \d{4}/u)).toBeVisible();
    const row = await deletionRow();
    expect(row?.state).toBe("scheduled");
    const giorni = ((row?.scheduledFor.getTime() ?? 0) - Date.now()) / 86_400_000;
    expect(giorni).toBeGreaterThan(E2E_DELETION_GRACE_DAYS - 1);
    expect(giorni).toBeLessThan(E2E_DELETION_GRACE_DAYS + 1);

    // L'esportazione resta ammessa fino alla Partenza: si prepara e si scarica dalla pagina di blocco.
    const prepara = page.getByRole("button", { name: "Prepara l'archivio" });
    await expect(async () => {
      await prepara.click();
      await expect(prepara).toBeDisabled({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("export-status")).toContainText("L'archivio è pronto", { timeout: 120_000 });
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Scarica" }).click()]);
    expect(download.suggestedFilename()).toMatch(/\.zip$/);

    await page.getByRole("button", { name: "Annulla la cancellazione" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    expect((await deletionRow())?.state).toBe("cancelled");
  });

  test("2. richiede di nuovo e il member vede lo stato e la scheda per uscire, senza annullare", async () => {
    await chiediDalleImpostazioni(owner.page);
    expect((await deletionRow())?.state).toBe("scheduled");

    const page = member.page;
    await page.goto("/bloccato");
    await expect(page.getByText("In cancellazione")).toBeVisible();
    await expect(page.getByText(/L'azienda verrà cancellata il/)).toBeVisible();
    await expect(page.getByText("Scarica i tuoi dati e lascia l'azienda")).toBeVisible();
    await expect(page.getByRole("button", { name: "Annulla la cancellazione" })).toHaveCount(0);
  });

  test("3. scaduta la data il cron cancella l'azienda e il login dell'owner non entra piu'", async () => {
    // Scadenza e avviso finale forzati: l'avviso (soglia 1) deve avere tra 20 ore e 7 giorni e seguire l'accensione.
    await withDb(async (db) => {
      await db.query(`update "OrganizationDeletion" set "scheduledFor" = now() - interval '1 hour' where "organizationId" = $1`, [ORG]);
      await db.query(
        `update "Subscription" set "lastDeletionWarningDays" = 1, "deletionWarnedAt" = now() - interval '2 days' where "organizationId" = $1`,
        [ORG],
      );
    });

    // Il tick lavora su tutto il database, non solo sull'azienda dello spec: altre cancellazioni scadute (residui di
    // altre corse) verrebbero eseguite. Meglio fallire qui che cancellare dati altrui. Le caselle email non contano:
    // il passo sync-email e' spento negli e2e (EMAIL_SYNC_DISABLED).
    const stray = await withDb(async (db) => ({
      expiredDeletions: (
        await db.query(`select 1 from "OrganizationDeletion" where "organizationId" <> $1 and "state" in ('scheduled', 'running') and "scheduledFor" <= now()`, [ORG])
      ).rowCount,
    }));
    expect(stray, "il cron tocca tutto il database: serve un database senza cancellazioni scadute altrui").toEqual({
      expiredDeletions: 0,
    });

    const secret = cronSecret();
    let state = "";
    for (let giro = 0; giro < 8; giro++) {
      const res = await owner.context.request.post(`${BASE}/api/internal/cron/tick`, { headers: { "x-cron-secret": secret }, timeout: 120_000 });
      expect(res.status(), await res.text()).toBe(200);
      state = (await deletionRow())?.state ?? "";
      if (state === "done") break;
    }
    expect(state).toBe("done");

    const left = await withDb(async (db) => {
      const org = await db.query(`select 1 from "Organization" where "id" = $1`, [ORG]);
      const users = await db.query(`select 1 from "User" where "id" = any($1)`, [[OWNER.id, MEMBER.id]]);
      return { org: org.rowCount, users: users.rowCount };
    });
    expect(left).toEqual({ org: 0, users: 0 });

    const ctx = await owner.context.browser()!.newContext({ baseURL: BASE });
    try {
      const page = await ctx.newPage();
      await page.goto("/login");
      await page.getByLabel("Email").fill(OWNER.email);
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Accedi", exact: true }).click();
      await expect(page.getByRole("button", { name: "Accedi", exact: true })).toBeEnabled();
      await page.goto("/dashboard");
      await expect(page).toHaveURL(/\/login/);
    } finally {
      await ctx.close();
    }
  });
});
