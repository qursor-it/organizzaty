import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test } from "@playwright/test";

/**
 * Azienda con la prova scaduta (multi-azienda, fase B3, task 4).
 *
 * L'owner entra e il layout della dashboard lo porta a /dashboard/bloccato (che una rewrite
 * serve da src/app/(blocco)/bloccato). La pagina offre la scheda di export, che parte anche
 * con l'azienda bloccata; le scritture sulle API rispondono 402; "Esci" porta al login;
 * una pagina della dashboard torna alla pagina di blocco. Un member vede solo "Esci".
 * L'azienda si crea con SQL e la scadenza si sposta nel passato, come gli e2e di B2.
 */

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = "e2e-blocco-2026!";
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);
const ORG = cuid("e2eloccatoorg");
const OWNER = { id: cuid("e2eloccatoowner"), email: "e2e-bloccato-owner@qursor.local", role: "owner" };
const MEMBER = { id: cuid("e2eloccatomember"), email: "e2e-bloccato-member@qursor.local", role: "member" };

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

/** Toglie tutto cio' che l'azienda di prova e i suoi utenti hanno nel database. */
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
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, 'Azienda bloccata', now(), now())`, [ORG]);
  // Prova scaduta da un mese: lo stato `locked` nasce dalla data.
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() - interval '30 days', now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${ORG}`, ORG],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [ORG]);
  const hash = await bcrypt.hash(PASSWORD, 4);
  for (const p of [OWNER, MEMBER]) {
    await db.query(
      `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, $2, $3, $4, true, now(), now())`,
      [p.id, `Utente ${p.id}`, p.email, hash],
    );
    await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${p.id}-profile`, p.id]);
    await db.query(
      `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, $4::"Role", now(), now())`,
      [`${p.id}-membership`, ORG, p.id, p.role],
    );
  }
}

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("Azienda con la prova scaduta", () => {
  test.beforeAll(async () => {
    await withDb(semina);
  });
  test.afterAll(async () => {
    await withDb(ripulisci);
  });

  async function accedi(page: import("@playwright/test").Page, email: string) {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Accedi", exact: true }).click();
  }

  test("scadenza mentre la dashboard e' aperta: la navigazione lato client porta alla pagina di blocco", async ({ page }) => {
    // Primo test del gruppo, cosi' lo stato dell'azienda non e' ancora in cache. Prova ancora valida: l'owner entra nella dashboard e lo stato dell'azienda finisce in cache.
    await withDb((db) => db.query(`update "Subscription" set "trialEndsAt" = now() + interval '5 days' where "organizationId" = $1`, [ORG]));
    await accedi(page, OWNER.email);
    await page.waitForURL(/\/dashboard(?!\/bloccato)/);
    // La prova scade; si aspetta la fine della cache dello stato (15 secondi) e di quella del router
    // (30 secondi: in produzione i link della sidebar sono prefetchati) senza ricaricare la pagina.
    await withDb((db) => db.query(`update "Subscription" set "trialEndsAt" = now() - interval '1 day' where "organizationId" = $1`, [ORG]));
    await page.waitForTimeout(35_000);
    // Navigazione lato client (link della sidebar): il layout non si riesegue e le pagine di sola lettura
    // non lanciano niente; `LockedWatcher` chiede lo stato al server e porta alla pagina di blocco.
    await page.getByRole("button", { name: "Contatti", exact: true }).click();
    await page.getByRole("link", { name: "Clienti", exact: true }).first().click();
    await page.waitForURL(/\/dashboard\/bloccato/);
    await expect(page.getByText("La tua prova è finita")).toBeVisible();
    await expect(page.getByText("Qualcosa non ha funzionato")).toHaveCount(0);
  });

  test("l'owner finisce sulla pagina di blocco, esporta, le API rifiutano, Esci va al login", async ({ page }) => {
    await withDb((db) => db.query(`update "Subscription" set "trialEndsAt" = now() - interval '1 day' where "organizationId" = $1`, [ORG]));
    await accedi(page, OWNER.email);
    await page.waitForURL(/\/dashboard\/bloccato/);
    await expect(page.getByText("La tua prova è finita")).toBeVisible();
    await expect(page.getByRole("button", { name: "Scegli un piano" })).toBeDisabled();
    await expect(page.getByText("Disponibile a breve")).toBeVisible();
    // Niente guscio della dashboard.
    await expect(page.getByRole("button", { name: "Account" })).toHaveCount(0);

    // Una pagina della dashboard riporta qui.
    await page.goto("/dashboard/task");
    await page.waitForURL(/\/dashboard\/bloccato/);

    // La scheda di export funziona con l'azienda bloccata (click ripetuto finche' la pagina e' idratata).
    await expect(page.getByText("Esporta i dati dell'azienda")).toBeVisible();
    const prepara = page.getByRole("button", { name: "Prepara l'archivio" });
    await expect(async () => {
      await prepara.click();
      await expect(prepara).toBeDisabled({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("export-status")).toBeVisible();

    // Le scritture sulle API sono rifiutate con 402.
    const status = await page.evaluate(async () => {
      const res = await fetch("/api/v1/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "non deve passare" }),
      });
      return res.status;
    });
    expect(status).toBe(402);

    await page.getByRole("button", { name: "Esci" }).click();
    await page.waitForURL(/\/login/);
  });

  test("un member vede solo Esci e il rimando al titolare", async ({ page }) => {
    await withDb((db) => db.query(`update "Subscription" set "trialEndsAt" = now() - interval '1 day' where "organizationId" = $1`, [ORG]));
    await accedi(page, MEMBER.email);
    await page.waitForURL(/\/dashboard\/bloccato/);
    await expect(page.getByText(/Rivolgiti al titolare dell'azienda/)).toBeVisible();
    await expect(page.getByText("Esporta i dati dell'azienda")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Scegli un piano" })).toHaveCount(0);
    await page.getByRole("button", { name: "Esci" }).click();
    await page.waitForURL(/\/login/);
  });
});
