import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * Esportazione dell'azienda (multi-azienda, fase B2), livello 2 della prova.
 *
 * Due aziende con dati, `e2e-export-a` ed `e2e-export-b`. L'owner di B apre le
 * Impostazioni, prepara l'archivio, vede lo stato "pronto" e la notifica nella
 * campanella, e scarica lo zip dal link firmato (302 verso il doppio S3 dell'e2e,
 * che non verifica la firma ma serve la GET con i suoi parametri). Un member non
 * vede la scheda e l'API gli dice di no; l'owner di A non scarica il job di B.
 *
 * Il job di esportazione usa pg_dump: servono gli strumenti Postgres (`PG_BIN_DIR`,
 * `DATABASE_URL_EXPORT`) e se mancano il test fallisce, non si salta.
 *
 * L'import dell'archivio e' coperto da `e2e/importazione-azienda.spec.ts`.
 */

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const EXPORT_DIR = path.join(__dirname, ".export");
const suffix = Date.now().toString(36);
const PASSWORD = "e2e-export-2026!";
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** PNG 1x1 valido: l'upload controlla i magic bytes. */
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

interface Persona {
  id: string;
  email: string;
  role: "owner" | "member";
}
interface Azienda {
  org: string;
  lettera: "a" | "b";
  owner: Persona;
  client: string;
  token: string;
  tokenId: string;
}

/**
 * Un id nella forma di `@default(cuid())` (25 caratteri, `c` iniziale), ma fisso: la
 * pulizia di un'esecuzione interrotta deve ritrovare le righe della precedente.
 */
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);

function azienda(lettera: "a" | "b"): Azienda {
  const org = cuid(`e2eexport${lettera}org`);
  return {
    org,
    lettera,
    owner: { id: cuid(`e2eexport${lettera}owner`), email: `e2e-export-${lettera}-owner@qursor.local`, role: "owner" },
    client: `${org}-cliente`,
    token: `hub_e2e${randomBytes(18).toString("base64url")}`,
    tokenId: `${org}-token`,
  };
}
const A = azienda("a");
const B = azienda("b");
const MEMBER_B: Persona = { id: cuid("e2eexportbmember"), email: "e2e-export-b-member@qursor.local", role: "member" };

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

/** Toglie tutto cio' che un'azienda di prova e i suoi utenti hanno nel database (tabelle scoperte dallo schema, ordine delle chiavi non noto). */
async function ripulisci(db: Client, org: string, userIds: string[]) {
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
        if (column_name === "organizationId") await db.query(`delete from "${table_name}" where "${column_name}" = $1`, [org]);
        else await db.query(`delete from "${table_name}" where "${column_name}" = any($1)`, [userIds]);
      } catch {
        failed.push({ table_name, column_name });
      }
    }
    pending = failed;
  }
  if (pending.length > 0) throw new Error(`Pulizia di ${org} incompleta: ${pending.map((p) => p.table_name).join(", ")}`);
  await db.query(`delete from "User" where "id" = any($1)`, [userIds]);
  await db.query(`delete from "Organization" where "id" = $1`, [org]);
}

async function semina(db: Client, a: Azienda, extra: Persona[]) {
  const persone = [a.owner, ...extra];
  await ripulisci(
    db,
    a.org,
    persone.map((p) => p.id),
  );
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, $2, now(), now())`, [a.org, `Azienda export ${a.lettera}`]);
  // Senza abbonamento getEntitlements fallisce chiuso: attivo e senza limiti (override -1), come le aziende di prova.
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "storageLimitBytesOverride", "userLimitOverride", "createdAt", "updatedAt")
     select $1, $2, p."id", 'active', -1, -1, now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${a.org}`, a.org],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [a.org]);
  const hash = await bcrypt.hash(PASSWORD, 4);
  for (const p of persone) {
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
  await db.query(`insert into "Client" ("id", "organizationId", "name", "createdAt", "updatedAt") values ($1, $2, $3, now(), now())`, [
    a.client,
    a.org,
    `Cliente ${a.lettera} ${suffix}`,
  ]);
  await db.query(
    `insert into "ApiToken" ("id", "organizationId", "userId", "name", "tokenHash", "kind", "createdAt") values ($1, $2, $3, 'E2E export', $4, 'api', now())`,
    [a.tokenId, a.org, a.owner.id, hashToken(a.token)],
  );
}

/** Contesto con la sessione di `persona` (un accesso per spec: il login ha un rate limit). */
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

test.describe.serial("Esportazione dell'azienda", () => {
  let owner: { context: BrowserContext; page: Page };
  let member: { context: BrowserContext; page: Page };
  let ownerA: { context: BrowserContext; page: Page };
  let jobId = "";
  const attesi = {
    clientName: `Cliente ${B.lettera} ${suffix}`,
    taskTitle: `Task export ${suffix}`,
    attachmentName: `allegato-${suffix}.png`,
    attachmentSha256: createHash("sha256").update(PNG_1PX).digest("hex"),
    quoteTitle: `Preventivo export ${suffix}`,
    quoteId: "",
  };

  test.beforeAll(async ({ browser, playwright }) => {
    mkdirSync(EXPORT_DIR, { recursive: true });
    await withDb(async (db) => {
      await semina(db, A, []);
      await semina(db, B, [MEMBER_B]);
    });

    // I dati di B passano dall'API (Bearer), come li creerebbe chi usa l'app.
    const api = await playwright.request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { Authorization: `Bearer ${B.token}` } });
    try {
      const task = await api.post("/api/v1/tasks", { data: { title: attesi.taskTitle, clientId: B.client } });
      expect(task.status(), await task.text()).toBe(201);

      const up = await api.post("/api/v1/attachments", {
        multipart: {
          entityType: "client",
          entityId: B.client,
          clientId: B.client,
          file: { name: attesi.attachmentName, mimeType: "image/png", buffer: PNG_1PX },
        },
      });
      expect(up.status(), await up.text()).toBe(201);

      const quote = await api.post("/api/v1/quotes", {
        data: { clientId: B.client, title: attesi.quoteTitle, lines: [{ title: "Analisi", quantity: 1, unitPrice: 1000 }] },
      });
      expect(quote.status(), await quote.text()).toBe(201);
      attesi.quoteId = ((await quote.json()) as { data: { id: string } }).data.id;
      const version = await api.post(`/api/v1/quotes/${attesi.quoteId}/versions`);
      expect(version.status(), await version.text()).toBe(201);
    } finally {
      await api.dispose();
    }

    // Un task anche in A: l'archivio di B non deve portarsi dietro nulla di A.
    const apiA = await playwright.request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { Authorization: `Bearer ${A.token}` } });
    try {
      const task = await apiA.post("/api/v1/tasks", { data: { title: `Task di A ${suffix}`, clientId: A.client } });
      expect(task.status(), await task.text()).toBe(201);
    } finally {
      await apiA.dispose();
    }

    owner = await accedi(browser, B.owner);
    member = await accedi(browser, MEMBER_B);
    ownerA = await accedi(browser, A.owner);
  });

  test.afterAll(async () => {
    await owner?.context.close();
    await member?.context.close();
    await ownerA?.context.close();
    await withDb(async (db) => {
      await ripulisci(db, A.org, [A.owner.id]);
      await ripulisci(db, B.org, [B.owner.id, MEMBER_B.id]);
    });
  });

  test("1. un member non vede la scheda e l'API lo rifiuta", async () => {
    await member.page.goto("/dashboard/impostazioni");
    await expect(member.page.getByRole("heading", { level: 1, name: "Impostazioni" })).toBeVisible();
    await expect(member.page.getByText("Esporta i dati dell'azienda")).toHaveCount(0);

    const post = await member.context.request.post("/api/v1/export");
    expect([401, 403]).toContain(post.status());
    const get = await member.context.request.get("/api/v1/export");
    expect([401, 403]).toContain(get.status());
  });

  test("2. l'owner prepara l'archivio, lo vede pronto e riceve la notifica", async () => {
    const page = owner.page;
    await page.goto("/dashboard/impostazioni#avanzate");
    await expect(page.getByText("Esporta i dati dell'azienda")).toBeVisible();
    await expect(page.getByText("Non hai ancora preparato nessun archivio.")).toBeVisible();

    // La pagina e' interattiva solo a idratazione avvenuta: si ripete il click finche' la richiesta non parte.
    const prepara = page.getByRole("button", { name: "Prepara l'archivio" });
    await expect(async () => {
      await prepara.click();
      await expect(prepara).toBeDisabled({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });

    await expect(page.getByTestId("export-status")).toContainText("L'archivio è pronto", { timeout: 120_000 });
    const scarica = page.getByRole("link", { name: "Scarica" });
    await expect(scarica).toBeVisible();
    jobId = ((await scarica.getAttribute("href")) ?? "").match(/export\/([^/]+)\/download/)?.[1] ?? "";
    expect(jobId).not.toBe("");

    // La notifica, aperta dalla campanella dopo un ricaricamento.
    await page.reload();
    await page.getByRole("button", { name: /^Notifiche/ }).click();
    await expect(page.getByText("Il tuo archivio è pronto")).toBeVisible();
  });

  test("3. il link firmato scarica lo zip", async () => {
    const page = owner.page;
    await page.goto("/dashboard/impostazioni#avanzate");
    const scarica = page.getByRole("link", { name: "Scarica" });
    await expect(scarica).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), scarica.click()]);
    const zipPath = path.join(EXPORT_DIR, "archivio-b.zip");
    await download.saveAs(zipPath);
    const bytes = readFileSync(zipPath);
    expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
    expect(bytes.length).toBeGreaterThan(1000);

    const counts = await withDb(async (db) => {
      const { rows } = await db.query(`select "tableCounts" from "ExportJob" where "id" = $1`, [jobId]);
      return rows[0]?.tableCounts as Record<string, number> | undefined;
    });
    expect(counts).toBeTruthy();
  });

  test("4. l'owner di A non scarica il job di B", async () => {
    const res = await ownerA.context.request.get(`/api/v1/export/${jobId}/download`, { maxRedirects: 0 });
    expect([403, 404]).toContain(res.status());
    expect(res.headers()["location"]).toBeUndefined();
    // E non vede nemmeno lo stato di B: per lui non c'e' nessun job.
    const stato = await ownerA.context.request.get("/api/v1/export");
    expect(stato.status()).toBe(200);
    expect(((await stato.json()) as { data: { job: unknown } }).data.job).toBeNull();
  });
});
