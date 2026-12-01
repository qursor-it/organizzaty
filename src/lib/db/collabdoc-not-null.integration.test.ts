import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * La migration `20261020090500_collabdoc_organization_not_null` sul database vero, dentro una
 * transazione che si annulla sempre: assegna le righe nulle riconducibili a un'entita', cancella
 * le altre e rende la colonna NOT NULL (un inserimento senza azienda poi fallisce).
 * Serve `DATABASE_URL` (il proprietario delle tabelle).
 */
const SQL = readFileSync(
  join(process.cwd(), "prisma/migrations/20261020090500_collabdoc_organization_not_null/migration.sql"),
  "utf8",
);
const url = process.env.DATABASE_URL?.trim();
if (!url) throw new Error("DATABASE_URL mancante: il test della migration non si salta in silenzio");

const client = new pg.Client({ connectionString: url });
const ORG = "zinteg-cdnn-org";

beforeAll(async () => {
  await client.connect();
});

afterAll(async () => {
  await client.end();
});

const insertDoc = (name: string) =>
  client.query(`INSERT INTO "CollabDoc" ("name", "state", "updatedAt", "organizationId") VALUES ($1, decode('00', 'hex'), now(), NULL)`, [name]);

describe("migration collabdoc_organization_not_null", () => {
  it("assegna la riga riconducibile a una nota, cancella le altre due e rifiuta poi le righe senza azienda", async () => {
    await client.query("BEGIN");
    try {
      // Stato di prima della migration: la colonna ammette NULL.
      await client.query('ALTER TABLE "CollabDoc" ALTER COLUMN "organizationId" DROP NOT NULL');
      await client.query(`INSERT INTO "Organization" ("id", "name", "updatedAt") VALUES ($1, 'ZInteg CollabDoc NotNull', now())`, [ORG]);
      await client.query(`INSERT INTO "User" ("id", "name", "email", "updatedAt") VALUES ('zinteg-cdnn-user', 'Utente', 'zinteg-cdnn@example.test', now())`);
      await client.query(
        `INSERT INTO "Task" ("id", "organizationId", "title", "code", "updatedAt") VALUES ('zinteg-cdnn-task', $1, 'T', 'ZCDNN-1', now())`,
        [ORG],
      );
      await client.query(
        `INSERT INTO "Note" ("id", "organizationId", "authorId", "content", "updatedAt") VALUES ('zinteg-cdnn-note', $1, 'zinteg-cdnn-user', '', now())`,
        [ORG],
      );
      await insertDoc("note:zinteg-cdnn-note");
      await insertDoc("task:zinteg-cdnn-task:description");
      await insertDoc("note:zinteg-cdnn-gone");
      await insertDoc("task:zinteg-cdnn-gone:description");

      await client.query(SQL);

      const rows = (
        await client.query(`SELECT "name", "organizationId" FROM "CollabDoc" WHERE "name" LIKE '%zinteg-cdnn-%' ORDER BY "name"`)
      ).rows;
      expect(rows).toEqual([
        { name: "note:zinteg-cdnn-note", organizationId: ORG },
        { name: "task:zinteg-cdnn-task:description", organizationId: ORG },
      ]);

      await client.query("SAVEPOINT senza_azienda");
      await expect(insertDoc("note:zinteg-cdnn-new")).rejects.toMatchObject({ code: "23502" });
      await client.query("ROLLBACK TO SAVEPOINT senza_azienda");
    } finally {
      await client.query("ROLLBACK");
    }
  });
});
