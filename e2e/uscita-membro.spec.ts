import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { startSmtpStub, type SmtpStub } from "./smtp-stub";

/**
 * Uscita di un membro (multi-azienda, fase C2, task 18b), con lo stub SMTP. Azienda dedicata `e2e-uscita`
 * (mai default-organization) con un owner e un member che ha dati personali: una nota privata, una nota
 * pubblica, un task assegnato a lui e creato da lui, una voce del registro.
 *
 * Il member scarica l'archivio dalla scheda "Scarica i tuoi dati e lascia l'azienda" del Profilo, sceglie
 * "Ho scaricato l'archivio", riscrive l'email, conferma con la password ed esce: arriva a /login?uscito=1 col
 * messaggio e non entra piu'. L'owner esporta ancora l'azienda (archivio pronto) e vede "Ex membro" come autore
 * della nota pubblica rimasta. Il task resta (dato di lavoro dell'azienda).
 */

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");
const PASSWORD = "e2e-uscita-2026!";
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);

const ORG = cuid("e2euscitaorg");
const OWNER = { id: cuid("e2euscitaowner"), email: "e2e-uscita-owner@qursor.local", role: "owner" as const };
const MEMBER = { id: cuid("e2euscitamember"), email: "e2e-uscita-member@qursor.local", role: "member" as const };
type Persona = { id: string; email: string; role: "owner" | "member" };
const NOTE_PUBLIC = `${ORG}-nota-pub`;
const NOTE_PRIVATE = `${ORG}-nota-priv`;
const TASK = `${ORG}-task`;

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
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, 'Azienda uscita E2E', now(), now())`, [ORG]);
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
  await db.query(
    `insert into "Note" ("id", "organizationId", "authorId", "title", "content", "isPublic", "createdAt", "updatedAt")
     values ($1, $3, $4, 'Nota pubblica del membro', 'Contenuto pubblico', true, now(), now()),
            ($2, $3, $4, 'Nota privata del membro', 'Contenuto privato', false, now(), now())`,
    [NOTE_PUBLIC, NOTE_PRIVATE, ORG, MEMBER.id],
  );
  await db.query(
    `insert into "Task" ("id", "organizationId", "code", "title", "assignedToId", "createdById", "createdAt", "updatedAt")
     values ($1, $2, 'E2EUSCITA-1', 'Task del membro', $3, $3, now(), now())`,
    [TASK, ORG, MEMBER.id],
  );
  await db.query(
    `insert into "AuditLog" ("id", "organizationId", "userId", "action", "entityType", "entityId", "createdAt")
     values ($1, $2, $3, 'task.create', 'task', $4, now())`,
    [`${ORG}-audit`, ORG, MEMBER.id, TASK],
  );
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

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Uscita di un membro", () => {
  test.setTimeout(240_000);
  let stub: SmtpStub;
  let dir = "";
  let owner: { context: BrowserContext; page: Page };
  let member: { context: BrowserContext; page: Page };

  test.beforeAll(async ({ browser }) => {
    dir = mkdtempSync(join(tmpdir(), "e2e-smtp-uscita-"));
    stub = await startSmtpStub({ dir, port: SMTP_PORT });
    await withDb(async (db) => {
      await semina(db);
      await db.query(`delete from "RateLimitBucket" where "key" like 'login:%'`);
    });
    owner = await accedi(browser, OWNER);
    member = await accedi(browser, MEMBER);
  });

  test.afterAll(async () => {
    await owner?.context.close();
    await member?.context.close();
    await stub?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
    await withDb(ripulisci);
  });

  test("1. il member scarica l'archivio ed esce", async () => {
    const page = member.page;
    await page.goto("/dashboard/profilo#lascia-azienda");
    const scheda = page.locator("#lascia-azienda").filter({ visible: true });
    await expect(scheda.getByText("Scarica i tuoi dati e lascia l'azienda")).toBeVisible();
    await expect(scheda.getByText(/1 nota privata/)).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent("download"), scheda.getByRole("link", { name: "Scarica l'archivio dei tuoi dati" }).click()]);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    const bytes = Buffer.concat(chunks);
    expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");

    // La pagina e' interattiva solo a idratazione avvenuta: si ripete finche' l'uscita non porta al login.
    await expect(async () => {
      await page.getByLabel("Ho scaricato l'archivio").check();
      await page.getByLabel("Riscrivi la tua email").fill(MEMBER.email);
      await page.getByLabel("La tua password").fill(PASSWORD);
      await page.getByRole("button", { name: "Lascia l'azienda" }).click();
      await expect(page).toHaveURL(/\/login\?uscito=1/, { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByText("Hai lasciato l'azienda: il tuo account è stato cancellato.")).toBeVisible();

    const left = await withDb(async (db) => {
      const priv = await db.query(`select 1 from "Note" where "id" = $1`, [NOTE_PRIVATE]);
      const task = await db.query<{ assignedToId: string | null }>(`select "assignedToId" from "Task" where "id" = $1`, [TASK]);
      return { priv: priv.rowCount, assigned: task.rows[0]?.assignedToId ?? null };
    });
    // Il task e' dato di lavoro dell'azienda: resta, con l'id di chi e' uscito (si legge come Ex membro).
    expect(left).toEqual({ priv: 0, assigned: MEMBER.id });
  });

  test("2. il login del member non entra piu'", async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: BASE });
    try {
      const page = await ctx.newPage();
      await page.goto("/login");
      await page.getByLabel("Email").fill(MEMBER.email);
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Accedi", exact: true }).click();
      await expect(page.getByRole("button", { name: "Accedi", exact: true })).toBeEnabled();
      await page.goto("/dashboard");
      await expect(page).toHaveURL(/\/login/);
    } finally {
      await ctx.close();
    }
  });

  test("3. l'owner esporta ancora l'azienda e vede Ex membro", async () => {
    const page = owner.page;
    await page.goto("/dashboard/impostazioni#avanzate");
    const prepara = page.getByRole("button", { name: "Prepara l'archivio" });
    await expect(async () => {
      await prepara.click();
      await expect(prepara).toBeDisabled({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("export-status")).toContainText("L'archivio è pronto", { timeout: 120_000 });

    await page.goto("/dashboard/note");
    const nota = page.getByRole("button", { name: /^Nota pubblica del membro/ });
    await expect(nota).toContainText("Ex membro");
  });
});
