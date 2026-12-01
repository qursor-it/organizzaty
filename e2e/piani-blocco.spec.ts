import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

/**
 * Il "Fatto quando" di B3: un'azienda di prova attraversa `trial`, `locked` e `active` a mano e i
 * limiti si vedono nell'app.
 *
 * 1. In prova: la scheda "Piano e consumi" mostra i limiti della fascia (valori di prova).
 * 2. La prova scade (SQL, `trialEndsAt` nel passato): dopo la cache dei diritti (15 s) le scritture
 *    rispondono 402, anche da una pagina aperta prima, e la dashboard porta alla pagina di blocco.
 * 3. Dalla pagina di blocco "Prepara l'archivio" funziona davvero (`/api/v1/export`, `requireUser`
 *    vero) e l'archivio diventa pronto.
 * 4. L'azienda si riattiva a mano (stato `active`): la dashboard torna normale e le scritture riescono.
 * 5. Con un override di spazio basso un upload e' rifiutato con il messaggio; alzando l'override
 *    nel database l'upload successivo riesce, senza deploy.
 *
 * L'app tiene la lettura dell'abbonamento 15 secondi: il test attende, non c'e' modo di svuotare la
 * cache di un altro processo. L'azienda si crea con SQL e si ripulisce, come gli e2e di B2.
 */

const PASSWORD = "e2e-piani-2026!";
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);
const ORG = cuid("e2epianiorg");
const OWNER = { id: cuid("e2epianiowner"), email: "e2e-piani-owner@qursor.local", role: "owner" };
const MEMBER = { id: cuid("e2epianimember"), email: "e2e-piani-member@qursor.local", role: "member" };

/** Un po' piu' dei 15 secondi di cache dei diritti. */
const ATTESA_CACHE_MS = 45_000;
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, 'Azienda in prova', now(), now())`, [ORG]);
  // Fascia Team, prova di 14 giorni da adesso.
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() + interval '14 days', now(), now() from "Plan" p where p."key" = 'team'`,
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

async function sql(query: string, params: unknown[] = []) {
  return withDb((db) => db.query(query, params));
}

async function accedi(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
}

/** Ricarica finche' la pagina porta (o non porta piu') alla pagina di blocco: la cache dura 15 s. */
async function attendiBlocco(page: Page, bloccata: boolean) {
  await expect(async () => {
    await page.goto("/dashboard/impostazioni");
    expect(/\/dashboard\/bloccato/.test(page.url())).toBe(bloccata);
  }).toPass({ timeout: ATTESA_CACHE_MS, intervals: [2_000] });
}

/** Titolo della scheda visibile: dopo una navigazione il router puo' tenere nascosta la copia della pagina precedente. */
const titoloScheda = (page: Page) => page.locator('[data-slot="card-title"]:visible', { hasText: "Piano e consumi" });

const chiama = (page: Page, method: string, url: string, body?: unknown) =>
  page.evaluate(
    async ({ method, url, body }) => {
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, text: await res.text() };
    },
    { method, url, body },
  );

const caricaPng = (page: Page, taskId: string) =>
  page.evaluate(
    async ({ taskId, b64 }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const form = new FormData();
      form.set("file", new File([bytes], "pixel.png", { type: "image/png" }));
      form.set("entityType", "task");
      form.set("entityId", taskId);
      const res = await fetch("/api/v1/attachments", { method: "POST", body: form });
      return { status: res.status, text: await res.text() };
    },
    { taskId, b64: PNG_BASE64 },
  );

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Azienda di prova: trial, locked, active e limiti", () => {
  test.setTimeout(240_000);
  let taskId = "";
  // Un solo accesso dell'owner per tutto il giro: il login ha il suo rate limit, e la sessione
  // resta valida anche con l'azienda bloccata.
  let contesto: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    await withDb(semina);
    contesto = await browser.newContext({ baseURL: process.env.BASE_URL ?? "http://localhost:3000" });
    page = await contesto.newPage();
    await accedi(page, OWNER.email);
    await page.waitForURL(/\/dashboard/);
  });
  test.afterAll(async () => {
    await contesto?.close();
    await withDb(ripulisci);
  });

  test("1. in prova l'owner vede Piano e consumi con i limiti di prova", async () => {
    await page.goto("/dashboard/impostazioni#piano");
    await expect(titoloScheda(page)).toBeVisible();
    await expect(page.getByText("Valori di prova")).toBeVisible();
    await expect(page.getByText(/Mancano 1[34] giorni/)).toBeVisible();
    await expect(page.getByText("0 B di 10 GB")).toBeVisible();
    await expect(page.getByText("0 euro di 2 euro")).toBeVisible();
    await expect(page.getByText("2 di 10 utenti")).toBeVisible();
    await expect(page.getByText("Si azzera il 1 del mese.")).toBeVisible();

    // Una scrittura vera, per avere un task da tentare di modificare piu' avanti.
    const creato = await chiama(page, "POST", "/api/v1/tasks", { title: "Task della prova" });
    expect(creato.status).toBe(201);
    taskId = (JSON.parse(creato.text) as { data: { id: string } }).data.id;
  });

  test("2. un member non vede Piano e consumi", async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: process.env.BASE_URL ?? "http://localhost:3000" });
    const page = await ctx.newPage();
    await accedi(page, MEMBER.email);
    await page.waitForURL(/\/dashboard/);
    await page.goto("/dashboard/impostazioni");
    await expect(titoloScheda(page)).toHaveCount(0);
    await ctx.close();
  });

  test("3. la prova scade: 402 anche da una scheda aperta prima, pagina di blocco, export dalla pagina di blocco", async () => {
    // Pagina aperta PRIMA della scadenza: da qui parte la scrittura "in ritardo".
    await page.goto("/dashboard/impostazioni#piano");
    await expect(titoloScheda(page)).toBeVisible();

    // Scade la prova; in piu' il limite di spazio basso per i casi seguenti (50 byte).
    await sql(
      `update "Subscription" set "trialEndsAt" = now() - interval '1 day', "storageLimitBytesOverride" = 50, "updatedAt" = now() where "organizationId" = $1`,
      [ORG],
    );

    // La cache dei diritti dura 15 s, e in sviluppo ogni rotta ha la sua copia: si attende che le
    // scritture dalla scheda aperta prima vengano rifiutate (la sonda tocca solo la descrizione).
    await expect(async () => {
      const r = await chiama(page, "PATCH", `/api/v1/tasks/${taskId}`, { description: "sonda" });
      expect(r.status).toBe(402);
    }).toPass({ timeout: ATTESA_CACHE_MS, intervals: [2_000] });
    const tardiva = await chiama(page, "PATCH", `/api/v1/tasks/${taskId}`, { title: "Cambiato dopo la scadenza" });
    expect(tardiva.status).toBe(402);
    const { rows } = await sql(`select "title" from "Task" where "id" = $1`, [taskId]);
    expect(rows[0].title).toBe("Task della prova");
    expect((await chiama(page, "POST", "/api/v1/tasks", { title: "non deve passare" })).status).toBe(402);

    await attendiBlocco(page, true);
    await expect(page.getByText("La tua prova è finita")).toBeVisible();

    // "Esporta i dati" dalla pagina di blocco: l'archivio diventa pronto.
    const prepara = page.getByRole("button", { name: "Prepara l'archivio" });
    await expect(async () => {
      await prepara.click();
      await expect(prepara).toBeDisabled({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("export-status")).toContainText("L'archivio è pronto", { timeout: 120_000 });
  });

  test("4. riattivata a mano: l'app torna utilizzabile; l'upload rispetta il limite", async () => {
    await sql(
      `update "Subscription" set "status" = 'active', "currentPeriodEndsAt" = now() + interval '30 days', "updatedAt" = now() where "organizationId" = $1`,
      [ORG],
    );
    await attendiBlocco(page, false);
    await page.goto("/dashboard/impostazioni#piano");
    await expect(titoloScheda(page)).toBeVisible();
    // Limite letto dal database: l'override di 50 byte.
    await expect(page.getByText(/ di 50 B/)).toBeVisible();

    await expect(async () => {
      const r = await chiama(page, "PATCH", `/api/v1/tasks/${taskId}`, { title: "Cambiato dopo la riattivazione" });
      expect(r.status).toBe(200);
    }).toPass({ timeout: ATTESA_CACHE_MS, intervals: [2_000] });

    // Upload oltre il limite di spazio: messaggio chiaro.
    const rifiutato = await caricaPng(page, taskId);
    expect(rifiutato.status).toBe(413);
    expect(rifiutato.text).toContain("libera spazio o chiedi più spazio");
  });

  test("5. alzando l'override nel database il successivo upload riesce, senza deploy", async () => {
    await sql(`update "Subscription" set "storageLimitBytesOverride" = -1, "updatedAt" = now() where "organizationId" = $1`, [ORG]);
    await expect(async () => {
      const r = await caricaPng(page, taskId);
      expect(r.status).toBe(201);
    }).toPass({ timeout: ATTESA_CACHE_MS, intervals: [2_000] });
  });
});
