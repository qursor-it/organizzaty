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
 * Accesso del supporto in sola lettura (B5b, task 17): l'owner dà il consenso dalle Impostazioni,
 * l'amministratore con TOTP entra dalla scheda dell'azienda con un motivo, vede i dati di lavoro,
 * non può scrivere (messaggio, 403 su un fetch POST) e non raggiunge finanza personale e impostazioni.
 * L'owner vede l'ingresso nell'Audit e riceve le email; "Esci" e la revoca chiudono la sessione.
 *
 * Le pagine di dettaglio (task, cliente, progetto) si aprono con la sola lettura: titolo, descrizione
 * e commento si vedono, il form per scrivere un commento no.
 */

const RAGIONE = "Sola lettura: sei in modalità supporto";
const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");
const cuid = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);
const ORG = cuid("e2esupportoorg");
const ORG_NAME = "Azienda Supporto E2E";
const OWNER = { id: cuid("e2esupportoowner"), email: "e2e-supporto-owner@qursor.local", password: "e2e-supporto-owner-2026!" };
const CLIENT = { id: cuid("e2esupportoclient"), name: "Cliente Supporto Visibile Srl" };
const TASK = {
  id: cuid("e2esupportotask"),
  title: "Task Supporto Visibile",
  description: "Descrizione del task per il supporto",
  comment: "Commento del cliente sul task",
};
const WORKSPACE = { id: cuid("e2esupportows"), name: "Board Supporto Visibile", column: cuid("e2esupportocol") };
const EVENTO = { id: cuid("e2esupportoevt"), title: "Evento Supporto Visibile" };
const PROJECT = { id: cuid("e2esupportoproj"), name: "Progetto Supporto Visibile" };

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
  await removeTestData(db, [ORG], [OWNER.id]);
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
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, 'Owner Supporto', $2, $3, true, now(), now())`,
    [OWNER.id, OWNER.email, await bcrypt.hash(OWNER.password, 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${OWNER.id}-profile`, OWNER.id]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, 'owner'::"Role", now(), now())`,
    [`${OWNER.id}-membership`, ORG, OWNER.id],
  );
  await db.query(
    `insert into "Client" ("id", "organizationId", "name", "type", "status", "country", "createdAt", "updatedAt")
     values ($1, $2, $3, 'company', 'active', 'IT', now(), now())`,
    [CLIENT.id, ORG, CLIENT.name],
  );
  await db.query(
    `insert into "KanbanWorkspace" ("id", "organizationId", "name", "createdById", "createdAt", "updatedAt") values ($1, $2, $3, $4, now(), now())`,
    [WORKSPACE.id, ORG, WORKSPACE.name, OWNER.id],
  );
  await db.query(
    `insert into "KanbanColumn" ("id", "organizationId", "workspaceId", "name", "status", "createdAt", "updatedAt")
     values ($1, $2, $3, 'In corso', 'in_progress'::"TaskStatus", now(), now())`,
    [WORKSPACE.column, ORG, WORKSPACE.id],
  );
  await db.query(
    `insert into "Task" ("id", "organizationId", "code", "title", "description", "workspaceId", "columnId", "createdAt", "updatedAt")
     values ($1, $2, 'TASK-1', $3, $4, $5, $6, now(), now())`,
    [TASK.id, ORG, TASK.title, TASK.description, WORKSPACE.id, WORKSPACE.column],
  );
  // Un evento a mezzogiorno di oggi (ora di Roma): compare nel mese corrente.
  await db.query(
    `insert into "CalendarEvent" ("id", "organizationId", "title", "startAt", "endAt", "createdAt", "updatedAt")
     values ($1, $2, $3, date_trunc('day', now()) + interval '10 hours', date_trunc('day', now()) + interval '11 hours', now(), now())`,
    [EVENTO.id, ORG, EVENTO.title],
  );
  await db.query(
    `insert into "Comment" ("id", "organizationId", "entityType", "entityId", "authorId", "body", "createdAt", "updatedAt")
     values ($1, $2, 'task', $3, $4, $5, now(), now())`,
    [`${TASK.id}-commento`, ORG, TASK.id, OWNER.id, TASK.comment],
  );
  await db.query(
    `insert into "Project" ("id", "organizationId", "clientId", "name", "description", "createdAt", "updatedAt")
     values ($1, $2, $3, $4, 'Descrizione del progetto per il supporto', now(), now())`,
    [PROJECT.id, ORG, CLIENT.id, PROJECT.name],
  );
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

async function auditActions(): Promise<string[]> {
  const { rows } = await withDb((db) =>
    db.query<{ action: string }>(`select "action" from "AuditLog" where "organizationId" = $1 and "action" like 'support.%' order by "createdAt"`, [ORG]),
  );
  return rows.map((r) => r.action);
}

const contestiAperti: BrowserContext[] = [];

test.use({ storageState: { cookies: [], origins: [] } });

test.describe.serial("Accesso del supporto", () => {
  test.setTimeout(240_000);
  let stub: SmtpStub;
  let dir = "";
  let owner: Page;
  let admin: Page;
  let secret = "";

  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "e2e-smtp-supporto-"));
    stub = await startSmtpStub({ dir, port: SMTP_PORT });
    await withDb(semina);
  });
  test.afterAll(async () => {
    await Promise.all(contestiAperti.splice(0).map((c) => c.close().catch(() => undefined)));
    await stub?.close();
    rmSync(dir, { recursive: true, force: true });
    // Il server puo' avere ancora una richiesta in corso: pulizia ripetuta.
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 500));
      await withDb(ripulisci);
    }
  });

  async function contesto(browser: import("@playwright/test").Browser): Promise<Page> {
    const c = await browser.newContext();
    contestiAperti.push(c);
    return c.newPage();
  }

  async function entra(motivo: string) {
    // Dalla dashboard si parte da una pagina vuota: il router della dashboard interromperebbe la navigazione.
    await admin.goto("about:blank");
    await admin.goto(`/piattaforma/aziende/${ORG}`);
    await admin.getByLabel("Motivo (ticket o richiesta del cliente)").fill(motivo);
    await admin.getByRole("button", { name: "Entra in sola lettura" }).click();
    await admin.waitForURL(/\/dashboard/);
    await expect(admin.getByRole("status").filter({ hasText: "Modalità supporto" })).toContainText(ORG_NAME);
  }

  // Il form dell'interruttore, dentro la card "Accesso del supporto" (titolo h3, per non confonderlo con l'h2 della card).
  const interruttore = (pagina: Page) =>
    pagina.locator("form").filter({ has: pagina.getByRole("heading", { name: "Interruttore del supporto", level: 3 }) });

  async function commutaInterruttore(pulsante: "Accendi" | "Spegni", messaggio: string, pagina: Page = admin) {
    await pagina.goto("about:blank");
    await pagina.goto(`/piattaforma/aziende/${ORG}`);
    const form = interruttore(pagina);
    await form.getByLabel("Motivo (almeno 10 caratteri)").fill("Richiesta del cliente per la prova");
    pagina.once("dialog", (d) => void d.accept());
    await form.getByRole("button", { name: pulsante, exact: true }).click();
    if (pulsante === "Spegni") await pagina.getByRole("alertdialog").getByRole("button", { name: "Spegni" }).click();
    await expect(pagina.getByText(messaggio)).toBeVisible();
  }

  test("owner e amministratore accedono; con l'interruttore spento non c'e' ne' scheda ne' Entra", async ({ browser }) => {
    owner = await contesto(browser);
    await accedi(owner, OWNER.email, OWNER.password);
    await owner.waitForURL(/\/dashboard/);

    admin = await contesto(browser);
    await accedi(admin, ADMIN.email, ADMIN.password);
    await expect(admin).toHaveURL(/\/login\/configura-totp$/);
    secret = (await admin.locator("span.font-mono").innerText()).trim();
    await admin.getByLabel("Codice").fill(codeFor(secret, 0));
    await admin.getByRole("button", { name: "Conferma" }).click();
    await admin.getByRole("button", { name: "Li ho salvati" }).click();
    await admin.waitForURL(/\/dashboard/);

    await admin.goto(`/piattaforma/aziende/${ORG}`);
    await expect(admin.getByRole("heading", { name: ORG_NAME })).toBeVisible();
    // Spento di default: il pannello lo dice e non offre l'ingresso.
    await expect(admin.getByText("Accesso del supporto spento per questa azienda")).toBeVisible();
    await expect(admin.getByRole("button", { name: "Entra in sola lettura" })).toHaveCount(0);

    // Nelle Impostazioni dell'azienda la scheda non compare.
    await owner.goto("/dashboard/impostazioni");
    await expect(owner.getByRole("heading", { level: 1, name: "Impostazioni" })).toBeVisible();
    await expect(owner.getByRole("button", { name: /Autorizza il supporto per 72 ore/ })).toHaveCount(0);
    await expect(owner.getByText("Il supporto non ha accesso ai dati dell'azienda.")).toHaveCount(0);
  });

  test("la piattaforma accende l'interruttore dal pannello: la scheda compare, ma senza consenso niente Entra", async () => {
    await commutaInterruttore("Accendi", "Accesso del supporto acceso per questa azienda");
    await expect(admin.getByRole("button", { name: "Entra in sola lettura" })).toHaveCount(0);
    await expect(admin.getByText("l'owner non ha dato il consenso")).toBeVisible();
  });

  test("l'owner attiva l'accesso: scadenza visibile ed email", async () => {
    await owner.goto("/dashboard/impostazioni#avanzate");
    // L'interruttore cambia in un altro contesto. Un cambio di solo hash non rilegge la pagina.
    await owner.reload();
    await expect(owner.getByText("Il supporto non ha accesso ai dati dell'azienda.")).toBeVisible();
    await owner.getByRole("button", { name: /Autorizza il supporto per 72 ore/ }).click();
    await expect(owner.getByText(/Accesso attivo.*fino al \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
    const corpo = await waitForEmail(dir, OWNER.email);
    expect(corpo).toContain("L'accesso del supporto di Organizzaty ai dati di");
    expect(await auditActions()).toContain("support.access_granted");
  });

  test("l'amministratore entra: banner, dati visibili, sola lettura, esclusioni", async () => {
    await entra("Ticket 4711 del cliente");

    await admin.goto("/dashboard/clienti");
    await expect(admin.getByText(CLIENT.name).first()).toBeVisible();
    await admin.goto("/dashboard/task");
    await expect(admin.getByText(TASK.title).first()).toBeVisible();

    // Creazione di un task: il pulsante e' spento con la ragione, il clic non apre nulla
    // e non si arriva alla pagina d'errore (resta solo come rete di sicurezza).
    const nuovo = admin.getByRole("button", { name: "Nuovo task" });
    await expect(nuovo).toBeDisabled();
    await expect(nuovo).toHaveAttribute("title", RAGIONE);
    await nuovo.click({ force: true });
    await expect(admin.getByRole("dialog")).toHaveCount(0);
    await expect(admin.getByRole("alert").filter({ hasText: "Sei in modalità supporto: sola lettura" })).toHaveCount(0);
    const creati = await withDb((db) => db.query(`select 1 from "Task" where "organizationId" = $1 and "title" = 'Task che non deve nascere'`, [ORG]));
    expect(creati.rows).toHaveLength(0);

    // Un POST dalla pagina riceve 403 dal middleware.
    const stato = await admin.evaluate(async () => {
      const r = await fetch("/api/v1/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "x" }) });
      return r.status;
    });
    expect(stato).toBe(403);

    // Finanza personale e impostazioni non si raggiungono.
    for (const percorso of ["/dashboard/finanza-personale", "/dashboard/impostazioni"]) {
      await admin.goto(percorso);
      if (percorso.endsWith("finanza-personale")) await expect(admin.getByText("Accesso negato")).toBeVisible();
      else await expect(admin.getByText("Pagina non trovata")).toBeVisible();
      await expect(admin.getByRole("button", { name: /Autorizza il supporto|Revoca ora/ })).toHaveCount(0);
      await expect(admin.getByRole("heading", { name: "Accesso del supporto" })).toHaveCount(0);
      await expect(admin.getByRole("heading", { name: "Finanza personale" })).toHaveCount(0);
    }
  });

  test("le pagine di dettaglio si aprono con la sola lettura", async () => {
    await admin.goto(`/dashboard/task/${TASK.id}`);
    await expect(admin.getByText(TASK.title).first()).toBeVisible();
    await expect(admin.getByText(TASK.description).first()).toBeVisible();
    await expect(admin.getByText(TASK.comment).first()).toBeVisible();
    // Nessuna pagina d'errore, e il form per scrivere un commento non compare.
    await expect(admin.getByText(/Qualcosa non ha funzionato|Pagina non trovata|Accesso negato/)).toHaveCount(0);
    await expect(admin.getByRole("button", { name: "Commenta", exact: true })).toHaveCount(0);
    // I controlli di scrittura sono spenti e dicono perche': titolo, campi, subtask, Elimina.
    await expect(admin.getByLabel("Titolo")).toHaveJSProperty("readOnly", true);
    await expect(admin.getByLabel("Scadenza")).toBeDisabled();
    await expect(admin.getByLabel("Ore stimate")).toBeDisabled();
    const elimina = admin.getByRole("button", { name: "Elimina" });
    await expect(elimina).toBeDisabled();
    await expect(elimina).toHaveAttribute("title", RAGIONE);
    await elimina.click({ force: true });
    await expect(admin.getByRole("alertdialog")).toHaveCount(0);
    await expect(admin.getByRole("note").filter({ hasText: RAGIONE })).toBeVisible();

    await admin.goto(`/dashboard/clienti/${CLIENT.id}`);
    await expect(admin.getByRole("heading", { name: CLIENT.name }).first()).toBeVisible();
    await expect(admin.getByText(/Qualcosa non ha funzionato|Pagina non trovata/)).toHaveCount(0);

    await admin.goto(`/dashboard/progetti/${PROJECT.id}`);
    await expect(admin.getByText(PROJECT.name).first()).toBeVisible();
    await expect(admin.getByText(/Qualcosa non ha funzionato|Pagina non trovata/)).toHaveCount(0);
  });

  test("la kanban carica la board con il task e il calendario spegne Google ed Elimina", async () => {
    await admin.goto("/dashboard/kanban");
    await expect(admin.getByText(WORKSPACE.name).first()).toBeVisible();
    await expect(admin.getByText("In corso").first()).toBeVisible();
    await expect(admin.getByText(TASK.title).first()).toBeVisible();

    // Evento aperto da un link diretto: il form di modifica ha lo switch di Google ed Elimina spenti.
    await admin.goto(`/dashboard/calendario?event=${EVENTO.id}`);
    const dialogo = admin.getByRole("dialog");
    await expect(dialogo.getByRole("heading", { name: "Modifica evento" })).toBeVisible();
    await expect(dialogo.getByRole("switch", { name: /Google Calendar/ })).toBeDisabled();
    const elimina = dialogo.getByRole("button", { name: "Elimina" });
    await expect(elimina).toBeDisabled();
    await expect(elimina).toHaveAttribute("title", RAGIONE);
    await admin.keyboard.press("Escape");

    // Dalla scheda rapida dell'evento: Google Calendar ed Elimina evento spenti.
    await admin.goto("/dashboard/calendario");
    await admin.getByRole("button", { name: new RegExp(EVENTO.title) }).first().click();
    const google = admin.getByRole("button", { name: "Google Calendar" });
    await expect(google).toBeDisabled();
    await expect(google).toHaveAttribute("title", RAGIONE);
    await expect(admin.getByRole("button", { name: "Elimina evento" })).toBeDisabled();
  });

  test("l'owner vede l'ingresso nell'Audit con il nome dell'operatore e riceve l'email", async () => {
    await owner.goto("/dashboard/audit");
    const riga = owner.getByRole("button", { name: "Dettaglio: Ingresso del supporto" }).first();
    await expect(riga).toBeVisible();
    // Colonna "Chi": il nome dell'operatore con "via supporto", non "Sistema". Il nome sta nel
    // layout largo; in quello stretto resta l'avatar con le iniziali.
    const chi = riga.getByRole("cell").nth(1);
    await expect(chi).toContainText("via supporto");
    await expect(chi).not.toContainText("Sistema");
    await expect(chi).toContainText(/Amministratore E2E|AE/);
    await expect(riga).toContainText("Ticket 4711 del cliente");
    await expect(async () => {
      expect(emailsTo(dir, OWNER.email).some((m) => m.includes("Un operatore del supporto di Organizzaty"))).toBe(true);
    }).toPass({ timeout: 30_000, intervals: [500] });
  });

  test("Esci chiude la sessione: banner sparito e fine nell'audit", async () => {
    await admin.getByRole("button", { name: "Esci", exact: true }).click();
    await admin.waitForURL(new RegExp(`/piattaforma/aziende/${ORG}`));
    await expect(admin.getByRole("status").filter({ hasText: "Modalità supporto" })).toHaveCount(0);
    // Direttamente /dashboard/overview: /dashboard rinvia lato client e interromperebbe la navigazione dopo.
    await admin.goto("/dashboard/overview");
    await expect(admin.getByRole("status").filter({ hasText: "Modalità supporto" })).toHaveCount(0);
    await expect(async () => {
      expect(await auditActions()).toContain("support.session_ended");
    }).toPass({ timeout: 15_000 });
  });

  test("l'owner revoca: la sessione di supporto cade alla richiesta dopo", async () => {
    await entra("Secondo ingresso per la revoca");

    await owner.goto("/dashboard/impostazioni#avanzate");
    await owner.getByRole("button", { name: "Revoca ora" }).click();
    await expect(owner.getByText("Il supporto non ha accesso ai dati dell'azienda.")).toBeVisible();

    // La verifica del consenso sta in cache per qualche secondo: si riprova.
    await expect(async () => {
      await admin.goto("/dashboard/clienti");
      await expect(admin.getByRole("status").filter({ hasText: "Modalità supporto" })).toHaveCount(0);
      await expect(admin.getByText(CLIENT.name)).toHaveCount(0);
    }).toPass({ timeout: 40_000, intervals: [2_000] });
    expect(await auditActions()).toContain("support.access_revoked");

    // Senza consenso l'amministratore non puo' rientrare.
    await admin.goto("about:blank");
    await admin.goto(`/piattaforma/aziende/${ORG}`);
    await expect(admin.getByRole("button", { name: "Entra in sola lettura" })).toHaveCount(0);
  });

  test("la piattaforma spegne l'interruttore con una sessione aperta: consenso revocato, sessione caduta, scheda sparita", async () => {
    await owner.goto("/dashboard/impostazioni#avanzate");
    await owner.getByRole("button", { name: /Autorizza il supporto per 72 ore/ }).click();
    await expect(owner.getByText(/Accesso attivo.*fino al \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
    await entra("Ingresso prima di spegnere l'interruttore");

    // In sessione di supporto le azioni sono in sola lettura: l'amministratore spegne da un altro
    // contesto, con la stessa sessione ma senza il cookie di supporto.
    const stato = await admin.context().storageState();
    const senzaSupporto = await (await admin.context().browser()!.newContext({
      storageState: { ...stato, cookies: stato.cookies.filter((c) => !/hub_support/.test(c.name)) },
    }));
    contestiAperti.push(senzaSupporto);
    const pannello = await senzaSupporto.newPage();
    await commutaInterruttore("Spegni", "Accesso del supporto spento: il consenso dell'owner è stato revocato", pannello);
    await expect(pannello.getByText("Accesso del supporto spento per questa azienda")).toBeVisible();
    await expect(pannello.getByRole("button", { name: "Entra in sola lettura" })).toHaveCount(0);

    // La sessione cade alla richiesta dopo la cache di pochi secondi.
    await expect(async () => {
      await admin.goto("/dashboard/clienti");
      await expect(admin.getByRole("status").filter({ hasText: "Modalità supporto" })).toHaveCount(0);
      await expect(admin.getByText(CLIENT.name)).toHaveCount(0);
    }).toPass({ timeout: 40_000, intervals: [2_000] });

    // Il consenso e' revocato dalla piattaforma e l'owner non vede piu' la scheda.
    const vivi = await withDb((db) => db.query(`select 1 from "SupportAccessGrant" where "organizationId" = $1 and "revokedAt" is null`, [ORG]));
    expect(vivi.rows).toHaveLength(0);
    await owner.reload();
    await expect(owner.getByRole("heading", { level: 1, name: "Impostazioni" })).toBeVisible();
    await expect(owner.getByRole("button", { name: /Autorizza il supporto|Revoca ora/ })).toHaveCount(0);
  });
});
