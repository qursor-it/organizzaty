import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { expect, test } from "@playwright/test";
import { sidebarItems, type NavItem } from "../src/navigation/sidebar-items";
import { E2E_CLIENT, E2E_OWNER, STORAGE_STATE } from "./seed";

/**
 * Gli ingressi che possono aver perso l'azienda (multi-azienda, fase A2).
 *
 * Da A2 ogni query su dati dell'azienda senza un contesto d'azienda lancia
 * `MissingOrganizationError`: l'app è "fail closed". Un test di unità prova il
 * singolo service, ma non dice se ogni ingresso reale (pagina del menu, Bearer,
 * link pubblico, logo, MCP) apre il contesto prima di toccare i dati. Qui si
 * percorrono, uno per uno, con il server vero.
 *
 * Il verdetto completo non sta solo nei test: dopo l'esecuzione va cercato nel
 * log del server (`MissingOrganizationError`, `CrossOrganizationError`, NOT NULL
 * su `organizationId`), perché una pagina può aver mostrato qualcosa lo stesso.
 */

const ORGANIZATION_ID = "default-organization";

/** Stessa funzione di `hashToken` in `src/lib/auth/api-token.ts`: non si importa, quel modulo tira dentro il client Prisma. */
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";

/** Contesto senza cookie: chi apre un link pubblico o chiama un'API col solo Bearer. */
const ANONIMO = { storageState: { cookies: [], origins: [] }, baseURL: BASE_URL };

/**
 * Voci del menu laterale, owner in edizione team: tutte, perché `permission` e
 * `feature` non nascondono nulla a un owner (e nel team ogni funzione esiste).
 * Generate da `sidebar-items.ts` invece che elencate, così una voce nuova entra
 * nel giro da sola. `/dashboard/profilo` non è nel menu ma è raggiunta dall'avatar.
 */
function urlDelMenu(items: NavItem[]): string[] {
  // Le voci madri senza pagina (es. "Contatti") non hanno un url da visitare.
  return items.flatMap((item) => [...(item.url ? [item.url] : []), ...urlDelMenu(item.subItems ?? [])]);
}
const PAGINE = [
  ...new Set([...sidebarItems.flatMap((group) => urlDelMenu(group.items)), "/dashboard/profilo"]),
];

/** Testo della pagina 404 (`src/components/errors/not-found-fallback.tsx`). */
const PAGINA_NON_TROVATA = "Pagina non trovata";

/** Testo dell'error boundary (`src/components/errors/error-fallback.tsx`). */
const TESTO_ERRORE = "Qualcosa non ha funzionato";

async function withDb<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL non impostata: E2E non eseguibili.");
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

const suffix = Date.now().toString(36);
const created = {
  apiTokenId: `e2e-org-token-${suffix}`,
  apiToken: `hub_e2e${randomBytes(18).toString("base64url")}`,
  shareId: `e2e-org-share-${suffix}`,
  shareToken: `e2e-org-share-token-${randomBytes(12).toString("hex")}`,
  sharePassword: "password-e2e-2026",
  proposalId: "",
  proposalToken: "",
  proposalTitle: `Call E2E azienda ${suffix}`,
};

test.describe.serial("Ingressi con l'azienda", () => {
  test.beforeAll(async ({ playwright }) => {
    await withDb(async (db) => {
      // Token API: stessa forma di `generateApiToken` (hash SHA-256 in colonna).
      await db.query(
        `insert into "ApiToken" ("id", "organizationId", "userId", "name", "tokenHash", "kind", "createdAt")
         values ($1, $2, $3, $4, $5, 'api', now())`,
        [created.apiTokenId, ORGANIZATION_ID, E2E_OWNER.id, "E2E azienda", hashToken(created.apiToken)],
      );

      // Condivisione file sul cliente seminato, con password nota.
      await db.query(
        `insert into "FileShare"
           ("id", "organizationId", "type", "title", "publicToken", "passwordHash", "passwordUpdatedAt",
            "clientId", "createdById", "createdAt", "updatedAt")
         values ($1, $2, 'download', $3, $4, $5, now(), $6, $7, now(), now())`,
        [
          created.shareId,
          ORGANIZATION_ID,
          `Condivisione E2E ${suffix}`,
          created.shareToken,
          await bcrypt.hash(created.sharePassword, 4),
          E2E_CLIENT.id,
          E2E_OWNER.id,
        ],
      );
    });

    // La proposta passa dall'API vera, con la sessione dell'owner: crea anche
    // gli orari e il token pubblico nell'azienda di chi la crea.
    const owner = await playwright.request.newContext({ baseURL: BASE_URL, storageState: STORAGE_STATE });
    try {
      const day = 24 * 60 * 60 * 1000;
      const start = new Date(Date.now() + 3 * day);
      const res = await owner.post("/api/v1/call-proposals", {
        data: {
          title: created.proposalTitle,
          clientId: E2E_CLIENT.id,
          shareExternally: true,
          slots: [
            { startAt: start.toISOString(), endAt: new Date(start.getTime() + 3_600_000).toISOString() },
            {
              startAt: new Date(start.getTime() + day).toISOString(),
              endAt: new Date(start.getTime() + day + 3_600_000).toISOString(),
            },
          ],
        },
      });
      expect(res.status(), await res.text()).toBe(201);
      const { data } = (await res.json()) as { data: { id: string; publicToken: string | null } };
      expect(data.publicToken).toBeTruthy();
      created.proposalId = data.id;
      created.proposalToken = data.publicToken!;
    } finally {
      await owner.dispose();
    }
  });

  test.afterAll(async () => {
    await withDb(async (db) => {
      await db.query('delete from "ApiToken" where "id" = $1', [created.apiTokenId]);
      await db.query('delete from "FileShare" where "id" = $1', [created.shareId]);
      // Gli orari e i voti seguono la proposta (onDelete: Cascade).
      if (created.proposalId) {
        await db.query('delete from "CallProposal" where "id" = $1', [created.proposalId]);
      }
    });
  });

  for (const url of PAGINE) {
    test(`1. menu: ${url} si apre senza errori`, async ({ page }) => {
      const response = await page.goto(url);
      expect(response, `nessuna risposta per ${url}`).not.toBeNull();
      expect(response!.status(), `stato di ${url}`).toBeLessThan(400);

      // Il layout del dashboard è montato: l'error boundary di una pagina
      // lascerebbe la sidebar, quello di primo livello no. Si attende la
      // pagina vera (main) e poi si controlla che non ci sia l'errore.
      await expect(page.locator("main").first()).toBeVisible();
      await page.waitForLoadState("load");
      await expect(page.getByText(TESTO_ERRORE)).toHaveCount(0);
      await expect(page.getByText("Application error")).toHaveCount(0);
    });
  }

  test("2. token API: GET /api/v1/clients solo col Bearer, senza cookie", async ({ playwright }) => {
    const anonimo = await playwright.request.newContext(ANONIMO);
    try {
      const res = await anonimo.get("/api/v1/clients", {
        headers: { Authorization: `Bearer ${created.apiToken}` },
      });
      expect(res.status(), await res.text()).toBe(200);
      const body = (await res.json()) as { data: { id: string }[] };
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.data.map((c) => c.id)).toContain(E2E_CLIENT.id);

      // Senza Bearer e senza cookie è 401, non un errore del server.
      const senza = await anonimo.get("/api/v1/clients");
      expect(senza.status()).toBe(401);
    } finally {
      await anonimo.dispose();
    }
  });

  test("3. link pubblico di una condivisione file: password, poi la lista", async ({ browser }) => {
    const context = await browser.newContext(ANONIMO);
    try {
      const page = await context.newPage();
      const response = await page.goto(`/s/${created.shareToken}`);
      expect(response!.status()).toBeLessThan(400);
      await expect(page.getByRole("heading", { name: `Condivisione E2E ${suffix}` })).toBeVisible();
      await expect(page.getByLabel("Password")).toBeVisible();
      await expect(page.getByText(TESTO_ERRORE)).toHaveCount(0);

      // Lo sblocco rilegge la riga nell'azienda del token (cookie firmato).
      await page.getByLabel("Password").fill(created.sharePassword);
      await page.getByRole("button", { name: "Sblocca" }).click();
      await expect(page.getByLabel("Password")).toHaveCount(0);
      await expect(page.getByText(TESTO_ERRORE)).toHaveCount(0);
      await expect(page.getByRole("heading", { name: `Condivisione E2E ${suffix}` })).toBeVisible();

      // Un token inventato è un 404, non un errore del server (lo stato HTTP non
      // si controlla: con `loading.tsx` la risposta parte prima del `notFound()`).
      await page.goto(`/s/token-che-non-esiste-${suffix}`);
      await expect(page.getByText(PAGINA_NON_TROVATA)).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("4. link pubblico di una proposta di call: gli orari", async ({ browser }) => {
    const context = await browser.newContext(ANONIMO);
    try {
      const page = await context.newPage();
      const response = await page.goto(`/call/${created.proposalToken}`);
      expect(response!.status()).toBeLessThan(400);
      await expect(page.getByRole("heading", { name: created.proposalTitle })).toBeVisible();
      // Un checkbox (invisibile, sr-only) per orario candidato.
      await expect(page.locator('input[name="slotIds"]')).toHaveCount(2);
      await expect(page.getByText(TESTO_ERRORE)).toHaveCount(0);

      await page.goto(`/call/token-che-non-esiste-${suffix}`);
      await expect(page.getByText(PAGINA_NON_TROVATA)).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("5. /login anonimo mostra il marchio", async ({ browser }) => {
    const context = await browser.newContext(ANONIMO);
    try {
      const page = await context.newPage();
      const response = await page.goto("/login");
      expect(response!.status()).toBeLessThan(400);
      await expect(page.getByText("Organizzaty").first()).toBeVisible();
      await expect(page.getByLabel("Email")).toBeVisible();
      await expect(page.getByText(TESTO_ERRORE)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("6. logo del marchio: 200 o 404, mai 500", async ({ playwright }) => {
    const anonimo = await playwright.request.newContext(ANONIMO);
    try {
      for (const query of [`?org=${ORGANIZATION_ID}`, ""]) {
        const res = await anonimo.get(`/api/v1/settings/brand-logo${query}`);
        expect([200, 404], `brand-logo${query}: ${res.status()}`).toContain(res.status());
      }
    } finally {
      await anonimo.dispose();
    }
  });

  test("7. MCP: Bearer sconosciuto è 401, non 500", async ({ playwright }) => {
    const anonimo = await playwright.request.newContext(ANONIMO);
    try {
      const res = await anonimo.post("/api/mcp", {
        headers: {
          Authorization: "Bearer hub_mcp_token-che-non-esiste",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      });
      expect(res.status(), await res.text()).toBe(401);
    } finally {
      await anonimo.dispose();
    }
  });
});
