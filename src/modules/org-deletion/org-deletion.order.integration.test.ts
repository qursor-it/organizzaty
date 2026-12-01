import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { foreignKeys } from "@/modules/exports/export.tables";
import { deletionOrder, FINAL_TABLES } from "./org-deletion.order";

/** Schema vero di `hub-verify-pg`, letto col proprietario (`DATABASE_URL`). */
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL mancante: il test legge il catalogo vero");
  await client.connect();
});
afterAll(async () => {
  await client.end();
});

/** Esegue `fn` in una transazione che si annulla sempre: le tabelle di prova non restano nel DB. */
async function inRollback<T>(fn: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    return await fn();
  } finally {
    await client.query("ROLLBACK");
  }
}

describe("deletionOrder", () => {
  it("copre ORGANIZATION_MODELS meno le tabelle finali", async () => {
    const { tables, finalTables } = await deletionOrder(client);
    expect(finalTables).toEqual([...FINAL_TABLES]);
    expect([...tables].sort()).toEqual([...ORGANIZATION_MODELS].filter((m) => !FINAL_TABLES.includes(m)).sort());
  });

  it("ogni chiave esterna tra tabelle dell'ordine ha il figlio prima del padre", async () => {
    const { tables } = await deletionOrder(client);
    const pos = new Map(tables.map((t, i) => [t, i]));
    let checked = 0;
    for (const { child, parent } of await foreignKeys(client)) {
      if (!pos.has(child) || !pos.has(parent) || child === parent) continue;
      expect(pos.get(child), `${child} prima di ${parent}`).toBeLessThan(pos.get(parent)!);
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it("elenca le chiavi auto-referenziali e non le conta nell'ordine", async () => {
    await inRollback(async () => {
      await client.query(
        `CREATE TABLE "ZzAlbero" (id text primary key, "organizationId" text not null, "parentId" text references "ZzAlbero"(id))`,
      );
      await client.query(`CREATE TABLE "ZzAltra" (id text primary key, "parentId" text references "ZzAltra"(id))`);
      const { selfReferences, tables } = await deletionOrder(client);
      expect(tables).toContain("ZzAlbero");
      // ZzAltra non e' d'azienda: la sua auto-referenza non interessa il motore.
      expect(selfReferences).toEqual([{ table: "ZzAlbero", column: "parentId" }]);
    });
  });

  it("nessuna tabella finale e' padre di una tabella dell'ordine", async () => {
    const { tables, finalTables } = await deletionOrder(client);
    const inOrder = new Set(tables);
    const bad = (await foreignKeys(client)).filter((fk) => finalTables.includes(fk.parent) && inOrder.has(fk.child));
    expect(bad).toEqual([]);
  });

  it("una tabella di prova con organizationId e una chiave verso Task entra nell'ordine prima di Task", async () => {
    await inRollback(async () => {
      await client.query(
        `CREATE TABLE "ZzFiglia" (id text primary key, "organizationId" text not null, "taskId" text references "Task"(id))`,
      );
      const { tables } = await deletionOrder(client);
      expect(tables).toContain("ZzFiglia");
      expect(tables.indexOf("ZzFiglia")).toBeLessThan(tables.indexOf("Task"));
    });
  });

  it("una tabella senza organizationId e con una chiave verso una tabella d'azienda fa fallire", async () => {
    await inRollback(async () => {
      await client.query(`CREATE TABLE "ZzOrfana" (id text primary key, "taskId" text references "Task"(id))`);
      await expect(deletionOrder(client)).rejects.toThrow(/ZzOrfana/);
    });
  });

  it("una tabella d'azienda figlia di una finale fa fallire", async () => {
    await inRollback(async () => {
      await client.query(
        `CREATE TABLE "ZzSuFinale" (id text primary key, "organizationId" text not null, "membershipId" text references "Membership"(id))`,
      );
      await expect(deletionOrder(client)).rejects.toThrow(/ZzSuFinale.*transazione finale/);
    });
  });

  it("una finale figlia di una tabella dell'ordine fa fallire", async () => {
    await inRollback(async () => {
      await client.query(`ALTER TABLE "OrganizationSettings" ADD COLUMN "zzTaskId" text REFERENCES "Task"(id)`);
      await expect(deletionOrder(client)).rejects.toThrow(/OrganizationSettings.*finale/);
    });
  });

  it("una tabella senza organizationId figlia di una finale fa fallire", async () => {
    await inRollback(async () => {
      await client.query(`CREATE TABLE "ZzSenzaOrg" (id text primary key, "membershipId" text references "Membership"(id))`);
      await expect(deletionOrder(client)).rejects.toThrow(/ZzSenzaOrg/);
    });
  });

  it("una chiave auto-referenziale composta fa fallire", async () => {
    await inRollback(async () => {
      await client.query(
        `CREATE TABLE "ZzComposta" (id text, "organizationId" text not null, "parentId" text, primary key (id, "organizationId"),
           foreign key ("parentId", "organizationId") references "ZzComposta"(id, "organizationId"))`,
      );
      await expect(deletionOrder(client)).rejects.toThrow(/ZzComposta.*piu' colonne/);
    });
  });

  it("un ciclo tra due tabelle di prova fa fallire", async () => {
    await inRollback(async () => {
      await client.query(`CREATE TABLE "ZzA" (id text primary key, "organizationId" text not null, "bId" text)`);
      await client.query(`CREATE TABLE "ZzB" (id text primary key, "organizationId" text not null, "aId" text references "ZzA"(id))`);
      await client.query(`ALTER TABLE "ZzA" ADD FOREIGN KEY ("bId") REFERENCES "ZzB"(id)`);
      await expect(deletionOrder(client)).rejects.toThrow(/Ciclo.*Zz/);
    });
  });

  it("le tabelle di prova non restano nel database", async () => {
    const { rows } = await client.query(`SELECT 1 FROM pg_tables WHERE tablename LIKE 'Zz%'`);
    expect(rows).toEqual([]);
  });
});
