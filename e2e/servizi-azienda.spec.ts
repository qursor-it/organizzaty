import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { Client } from "pg";
import { expect, test } from "@playwright/test";
import * as Y from "yjs";

/**
 * Servizi collaterali con due aziende (multi-azienda, fase A4).
 *
 * Aziende `e2e-servizi-a` e `e2e-servizi-b`, ognuna con owner, cliente, token API,
 * condivisione file e marchio propri. Si prova: un token di A su una risorsa di B
 * è 404; `/s/<token>` mostra il marchio e il logo dell'azienda del link; un file
 * nuovo prende la chiave `org/<azienda>/...` mentre uno con la chiave vecchia si
 * scarica e si cancella; il WebSocket del collab rifiuta il ticket di B su una
 * nota di A, e la presenza di A non compare nello snapshot di B. Lo storage è il
 * doppio S3 in memoria del giro.
 *
 * Il verdetto completo non sta solo nei test: dopo l'esecuzione va cercato nel log
 * del server e del sidecar (`MissingOrganizationError`, `CrossOrganizationError`,
 * NOT NULL su `organizationId`).
 */

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const COLLAB_HOST = `127.0.0.1:${process.env.COLLAB_PORT ?? 4366}`;
const S3_BASE = `http://127.0.0.1:${process.env.E2E_S3_PORT ?? "4398"}/hub-e2e`;
const suffix = Date.now().toString(36);

/** Stessa funzione di `hashToken` in `src/lib/auth/api-token.ts`: non si importa, quel modulo tira dentro il client Prisma. */
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** PNG 1x1 valido: l'upload controlla i magic bytes. */
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

interface Azienda {
  org: string;
  user: string;
  client: string;
  tokenId: string;
  token: string;
  shareId: string;
  shareToken: string;
  marchio: string;
}

function azienda(lettera: "a" | "b"): Azienda {
  return {
    org: `e2e-servizi-${lettera}`,
    user: `e2e-servizi-${lettera}-owner`,
    client: `e2e-servizi-${lettera}-cliente`,
    tokenId: `e2e-servizi-${lettera}-token`,
    token: `hub_e2e${randomBytes(18).toString("base64url")}`,
    shareId: `e2e-servizi-${lettera}-share`,
    shareToken: `e2e-servizi-${lettera}-${randomBytes(10).toString("hex")}`,
    marchio: `Marchio ${lettera.toUpperCase()} ${suffix}`,
  };
}
const A = azienda("a");
const B = azienda("b");
/** Il docName del collab accetta solo id alfanumerici di 20-40 caratteri (`ID_PATTERN` in `src/lib/collab/registry.ts`). */
const NOTA_A = `e2eservizinotaa${suffix}`;
const ALLEGATO_VECCHIO = `e2e-servizi-allegato-vecchio-${suffix}`;
const CHIAVE_VECCHIA = `clients/e2e-servizi-vecchio-${suffix}.png`;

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

/**
 * Toglie tutto ciò che un'azienda di prova e il suo owner hanno nel database. Le
 * tabelle si scoprono dallo schema (colonne `organizationId` e `userId`); l'ordine
 * delle chiavi esterne non si conosce, quindi si ripassa finché i vincoli lo permettono.
 */
async function ripulisci(db: Client, a: Azienda) {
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
        await db.query(`delete from "${table_name}" where "${column_name}" = $1`, [
          column_name === "organizationId" ? a.org : a.user,
        ]);
      } catch {
        failed.push({ table_name, column_name });
      }
    }
    pending = failed;
  }
  if (pending.length > 0) throw new Error(`Pulizia di ${a.org} incompleta: ${pending.map((p) => p.table_name).join(", ")}`);
  await db.query(`delete from "User" where "id" = $1`, [a.user]);
  await db.query(`delete from "Organization" where "id" = $1`, [a.org]);
}

async function semina(db: Client, a: Azienda) {
  await ripulisci(db, a);
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, $2, now(), now())`, [a.org, a.marchio]);
  // Senza abbonamento getEntitlements fallisce chiuso: attivo e senza limiti (override -1), come le aziende di prova.
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "storageLimitBytesOverride", "userLimitOverride", "createdAt", "updatedAt")
     select $1, $2, p."id", 'active', -1, -1, now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${a.org}`, a.org],
  );
  await db.query(
    `insert into "OrganizationSettings" ("organizationId", "brandName", "brandLogoUrl", "updatedAt") values ($1, $2, $3, now())`,
    [a.org, a.marchio, `/api/v1/settings/brand-logo?org=${a.org}&v=e2e`],
  );
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, $2, $3, null, true, now(), now())`,
    [a.user, `Owner ${a.org}`, `${a.org}@qursor.local`],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${a.user}-profile`, a.user]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, 'owner', now(), now())`,
    [`${a.org}-membership`, a.org, a.user],
  );
  await db.query(`insert into "Client" ("id", "organizationId", "name", "createdAt", "updatedAt") values ($1, $2, $3, now(), now())`, [
    a.client,
    a.org,
    `Cliente ${a.org}`,
  ]);
  await db.query(
    `insert into "ApiToken" ("id", "organizationId", "userId", "name", "tokenHash", "kind", "createdAt") values ($1, $2, $3, 'E2E servizi', $4, 'api', now())`,
    [a.tokenId, a.org, a.user, hashToken(a.token)],
  );
  await db.query(
    `insert into "FileShare" ("id", "organizationId", "type", "title", "publicToken", "passwordHash", "passwordUpdatedAt", "clientId", "createdById", "createdAt", "updatedAt")
     values ($1, $2, 'download', $3, $4, $5, now(), $6, $7, now(), now())`,
    [a.shareId, a.org, `Condivisione ${a.org}`, a.shareToken, await bcrypt.hash("password-e2e-2026", 4), a.client, a.user],
  );
}

const ANONIMO = { storageState: { cookies: [], origins: [] }, baseURL: BASE_URL };
const bearer = (a: Azienda) => ({ Authorization: `Bearer ${a.token}` });

interface Stanza {
  esito: "aperta" | "rifiutata" | "timeout";
  /** Motivo dato dal sidecar quando rifiuta. */
  motivo: string;
  chiudi: () => void;
}

/** Apre una stanza del collab con un ticket e dice com'è andata; la connessione resta aperta finché non si chiama `chiudi`. */
function apriStanza(name: string, ticket: string): Promise<Stanza> {
  return new Promise((resolve) => {
    let provider: HocuspocusProvider | undefined;
    const finito = (esito: Stanza["esito"], motivo: string) => {
      clearTimeout(timer);
      resolve({ esito, motivo, chiudi: () => provider?.destroy() });
    };
    const timer = setTimeout(() => finito("timeout", ""), 10_000);
    provider = new HocuspocusProvider({
      url: `ws://${COLLAB_HOST}`,
      name,
      token: ticket,
      document: new Y.Doc(),
      onAuthenticated: () => finito("aperta", ""),
      onAuthenticationFailed: ({ reason }) => finito("rifiutata", reason),
    });
  });
}

test.describe.serial("Servizi collaterali con due aziende", () => {
  test.beforeAll(async () => {
    await withDb(async (db) => {
      await semina(db, A);
      await semina(db, B);
      await db.query(
        `insert into "Note" ("id", "organizationId", "authorId", "title", "content", "isPublic", "createdAt", "updatedAt")
         values ($1, $2, $3, 'Nota E2E di A', '<p>riservata ad A</p>', true, now(), now())`,
        [NOTA_A, A.org, A.user],
      );
      await db.query(
        `insert into "Attachment" ("id", "organizationId", "entityType", "entityId", "fileName", "storageBackend", "storageKey", "fileSize", "mimeType", "uploadedById", "clientId", "createdAt")
         values ($1, $2, 'client', $3, 'vecchio.png', 's3', $4, $5, 'image/png', $6, $3, now())`,
        [ALLEGATO_VECCHIO, A.org, A.client, CHIAVE_VECCHIA, PNG_1PX.length, A.user],
      );
    });
    // L'oggetto con la chiave vecchia sta già sullo storage, com'era prima di A4.
    const put = await fetch(`${S3_BASE}/${CHIAVE_VECCHIA}`, { method: "PUT", body: PNG_1PX, headers: { "Content-Type": "image/png" } });
    expect(put.ok).toBe(true);
  });

  test.afterAll(async () => {
    await withDb(async (db) => {
      await ripulisci(db, A);
      await ripulisci(db, B);
    });
  });

  test("1. un token di A su un cliente di B: 404; sul suo: 200", async ({ playwright }) => {
    const api = await playwright.request.newContext(ANONIMO);
    try {
      const daB = await api.get(`/api/v1/clients/${B.client}`, { headers: bearer(A) });
      expect(daB.status(), await daB.text()).toBe(404);
      const suo = await api.get(`/api/v1/clients/${A.client}`, { headers: bearer(A) });
      expect(suo.status(), await suo.text()).toBe(200);
    } finally {
      await api.dispose();
    }
  });

  test("2. /s/<token> mostra il marchio e il logo dell'azienda del link", async ({ browser }) => {
    const context = await browser.newContext(ANONIMO);
    try {
      const page = await context.newPage();
      for (const [propria, altra] of [[A, B], [B, A]] as const) {
        await page.goto(`/s/${propria.shareToken}`);
        await expect(page.getByText(propria.marchio, { exact: true })).toBeVisible();
        await expect(page.getByText(altra.marchio, { exact: true })).toHaveCount(0);
        await expect(page.getByAltText(propria.marchio)).toHaveAttribute("src", new RegExp(`org=${propria.org}`));
      }
    } finally {
      await context.close();
    }
  });

  test("3. un file nuovo prende la chiave org/<azienda>/, uno vecchio si scarica e si cancella", async ({ playwright }) => {
    const api = await playwright.request.newContext(ANONIMO);
    try {
      const nuovo = await api.post("/api/v1/attachments", {
        headers: bearer(A),
        multipart: { entityType: "client", entityId: A.client, file: { name: "pixel.png", mimeType: "image/png", buffer: PNG_1PX } },
      });
      expect(nuovo.status(), await nuovo.text()).toBe(201);
      const nuovoId = ((await nuovo.json()) as { data: { id: string } }).data.id;
      const chiave = await withDb(async (db) =>
        (await db.query<{ storageKey: string }>(`select "storageKey" from "Attachment" where "id" = $1`, [nuovoId])).rows[0].storageKey,
      );
      expect(chiave).toMatch(new RegExp(`^org/${A.org}/clients/${A.client}/[0-9a-f-]+\\.png$`));
      expect((await fetch(`${S3_BASE}/${chiave}`)).status).toBe(200);

      // Il vecchio: stesso download, stessa cancellazione, chiave senza prefisso.
      const scarico = await api.get(`/api/v1/attachments/${ALLEGATO_VECCHIO}/download`, { headers: bearer(A) });
      expect(scarico.status(), await scarico.text()).toBe(200);
      expect((await scarico.body()).equals(PNG_1PX)).toBe(true);

      // B non arriva al file di A.
      const daB = await api.get(`/api/v1/attachments/${ALLEGATO_VECCHIO}/download`, { headers: bearer(B) });
      expect(daB.status()).toBe(404);

      const elimina = await api.delete(`/api/v1/attachments/${ALLEGATO_VECCHIO}`, { headers: bearer(A) });
      expect(elimina.status(), await elimina.text()).toBeLessThan(300);
      expect((await fetch(`${S3_BASE}/${CHIAVE_VECCHIA}`)).status).toBe(404);
    } finally {
      await api.dispose();
    }
  });

  test("4. il WebSocket del collab: il ticket di B non apre la nota di A, quello di A si; la presenza resta in A", async ({
    playwright,
  }) => {
    const api = await playwright.request.newContext(ANONIMO);
    const aperte: Stanza[] = [];
    try {
      const ticketDi = async (a: Azienda) => {
        const res = await api.get("/api/v1/collab/ticket", { headers: bearer(a) });
        expect(res.status(), await res.text()).toBe(200);
        return ((await res.json()) as { data: { ticket: string } }).data.ticket;
      };
      const docName = `note:${NOTA_A}`;

      const diB = await apriStanza(docName, await ticketDi(B));
      aperte.push(diB);
      expect(diB.esito, diB.motivo).toBe("rifiutata");

      const diA = await apriStanza(docName, await ticketDi(A));
      aperte.push(diA);
      expect(diA.esito, diA.motivo).toBe("aperta");

      // La presenza: lo snapshot interno del sidecar, chiesto per azienda.
      const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
      expect(secret, "AUTH_SECRET non impostato").toBeTruthy();
      const snapshotDi = async (a: Azienda) => {
        const res = await fetch(`http://${COLLAB_HOST}/presence?organization=${encodeURIComponent(a.org)}`, {
          headers: { "x-collab-secret": secret as string },
        });
        expect(res.status).toBe(200);
        return (await res.json()) as Record<string, { userId: string }[]>;
      };
      await expect.poll(async () => Object.keys(await snapshotDi(A))).toContain(docName);
      expect((await snapshotDi(A))[docName].map((v) => v.userId)).toEqual([A.user]);
      expect(Object.keys(await snapshotDi(B))).not.toContain(docName);
    } finally {
      for (const stanza of aperte) stanza.chiudi();
      await api.dispose();
    }
  });
});
