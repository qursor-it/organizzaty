import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * La migration `20261010090200_lowercase_emails` sul database vero, dentro una transazione che si
 * annulla sempre: porta in minuscolo le email esistenti di User e Invitation, si ferma con un
 * messaggio chiaro se due righe differiscono solo per le maiuscole, e lascia un CHECK che
 * rifiuta le email non canoniche. Serve `DATABASE_URL` (il proprietario delle tabelle).
 */
const SQL = readFileSync(join(process.cwd(), "prisma/migrations/20261010090200_lowercase_emails/migration.sql"), "utf8");
const url = process.env.DATABASE_URL?.trim();
if (!url) throw new Error("DATABASE_URL mancante: il test della migration non si salta in silenzio");

const client = new pg.Client({ connectionString: url });
const ORG = "zinteg-lc-org";
let n = 0;

beforeAll(async () => {
  await client.connect();
});

afterAll(async () => {
  await client.end();
});

/** Prepara lo stato di prima della migration (senza i CHECK), esegue `fn` e annulla tutto. */
async function inTransaction<T>(fn: () => Promise<T>): Promise<T> {
  n = 0;
  await client.query("BEGIN");
  try {
    await client.query('ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_email_lowercase_check"');
    await client.query('ALTER TABLE "Invitation" DROP CONSTRAINT IF EXISTS "Invitation_email_lowercase_check"');
    // Prima di questa migration non c'era l'indice unico dei pending (20261012100000): senza, si possono seminare i doppi.
    await client.query('DROP INDEX IF EXISTS "Invitation_pending_per_email"');
    await client.query(`INSERT INTO "Organization" ("id", "name", "updatedAt") VALUES ($1, 'ZInteg Lowercase', now())`, [ORG]);
    return await fn();
  } finally {
    await client.query("ROLLBACK");
  }
}

const user = (id: string, email: string) =>
  client.query(`INSERT INTO "User" ("id", "name", "email", "updatedAt") VALUES ($1, 'Utente', $2, now())`, [id, email]);


const invitation = (email: string, status = "pending", organizationId = ORG) =>
  client.query(
    `INSERT INTO "Invitation" ("id", "organizationId", "email", "name", "tokenHash", "status", "expiresAt", "invitedById", "updatedAt")
     VALUES ($1, $2, $3, 'Invitato', $4, $5::"InvitationStatus", now() + interval '7 days', 'zinteg-lc-inviter', now())`,
    [`zinteg-lc-inv-${n}`, organizationId, email, `zinteg-lc-hash-${n++}`, status],
  );

const emailsOf = async (table: "User" | "Invitation", ids: string[]) =>
  (await client.query(`SELECT "email" FROM "${table}" WHERE "id" = ANY($1) ORDER BY "id"`, [ids])).rows.map((r) => r.email as string);

describe("migration lowercase_emails", () => {
  it("porta in minuscolo e toglie gli spazi a utenti e inviti, lasciando intatte le email gia' canoniche", async () => {
    await inTransaction(async () => {
      await user("zinteg-lc-u1", "  Mario.Rossi@Esempio.IT ");
      await user("zinteg-lc-u2", "luisa@esempio.it");
      await user("zinteg-lc-u3", "Local.Owner@Studio.it");
      await invitation("Paolo@Esempio.it");
      await invitation("giulia@esempio.it");

      await client.query(SQL);

      expect(await emailsOf("User", ["zinteg-lc-u1", "zinteg-lc-u2", "zinteg-lc-u3"])).toEqual([
        "mario.rossi@esempio.it",
        "luisa@esempio.it",
        "local.owner@studio.it",
      ]);
      expect(await emailsOf("Invitation", ["zinteg-lc-inv-0", "zinteg-lc-inv-1"])).toEqual(["paolo@esempio.it", "giulia@esempio.it"]);
    });
  });

  it("dopo la migration il database rifiuta un'email non canonica, su User e su Invitation", async () => {
    await inTransaction(async () => {
      await client.query(SQL);
      await client.query("SAVEPOINT s1");
      await expect(user("zinteg-lc-bad1", "Maiuscola@esempio.it")).rejects.toMatchObject({
        code: "23514",
        constraint: "User_email_lowercase_check",
      });
      await client.query("ROLLBACK TO SAVEPOINT s1");
      await expect(user("zinteg-lc-bad2", " spazio@esempio.it")).rejects.toMatchObject({ code: "23514" });
      await client.query("ROLLBACK TO SAVEPOINT s1");
      await expect(invitation("Invito@esempio.it")).rejects.toMatchObject({
        code: "23514",
        constraint: "Invitation_email_lowercase_check",
      });
      await client.query("ROLLBACK TO SAVEPOINT s1");
      await user("zinteg-lc-ok", "canonica@esempio.it");
    });
  });

  it("due utenti che differiscono solo per le maiuscole: la migration fallisce dicendo quali e non cambia niente", async () => {
    await inTransaction(async () => {
      await user("zinteg-lc-d1", "Doppio@Esempio.it");
      await user("zinteg-lc-d2", "doppio@esempio.it");
      await user("zinteg-lc-d3", "Altro@Esempio.it");
      await client.query("SAVEPOINT prima");
      const error = await client.query(SQL).catch((e: unknown) => e as Error);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('"Doppio@Esempio.it", "doppio@esempio.it"');
      expect((error as Error).message).not.toContain("Altro@Esempio.it");
      await client.query("ROLLBACK TO SAVEPOINT prima");
      expect(await emailsOf("User", ["zinteg-lc-d1", "zinteg-lc-d2", "zinteg-lc-d3"])).toEqual([
        "Doppio@Esempio.it",
        "doppio@esempio.it",
        "Altro@Esempio.it",
      ]);
    });
  });

  it("due inviti pending della stessa azienda con email scritte diversamente: fallisce; gli altri casi no", async () => {
    await inTransaction(async () => {
      await invitation("Coppia@Esempio.it");
      await invitation("coppia@esempio.it");
      await client.query("SAVEPOINT prima");
      const error = await client.query(SQL).catch((e: unknown) => e as Error);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('"Coppia@Esempio.it", "coppia@esempio.it"');
      expect((error as Error).message).toContain(ORG);
      await client.query("ROLLBACK TO SAVEPOINT prima");
    });

    await inTransaction(async () => {
      // Stessa riga ripetuta identica (due inviti insieme), uno revocato con altre maiuscole.
      await invitation("uguale@esempio.it");
      await invitation("uguale@esempio.it");
      await invitation("Revocato@Esempio.it", "revoked");
      await invitation("revocato@esempio.it");
      await client.query(SQL);
      expect(await emailsOf("Invitation", ["zinteg-lc-inv-0", "zinteg-lc-inv-1", "zinteg-lc-inv-2", "zinteg-lc-inv-3"])).toEqual([
        "uguale@esempio.it",
        "uguale@esempio.it",
        "revocato@esempio.it",
        "revocato@esempio.it",
      ]);
    });
  });

  it("e' gia' applicata: i due CHECK esistono nel database", async () => {
    const { rows } = await client.query(
      `SELECT conname FROM pg_constraint WHERE conname IN ('User_email_lowercase_check', 'Invitation_email_lowercase_check') ORDER BY conname`,
    );
    expect(rows.map((r) => r.conname)).toEqual(["Invitation_email_lowercase_check", "User_email_lowercase_check"]);
  });
});
