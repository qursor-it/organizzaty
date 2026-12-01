import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import { applyMemberExit } from "./member-exit.apply";
import { MEMBER_EXIT_RULES } from "./member-exit.rules";

/** applyMemberExit sul database vero: aziende e utenti creati dal test, ripuliti alla fine. */
const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
const s = randomUUID().slice(0, 8);
const id = (n: string) => `${n}-${s}`;
const O1 = id("o1");
const O2 = id("o2");
const U = id("u");
const V = id("v");
const run = (sql: string, params: unknown[] = []) => owner.query(sql, params);
const tableOf = (key: string) => (key.includes("/") ? key.split("/")[1]! : key.split(".")[0]!);

async function count(sql: string, params: unknown[] = []): Promise<number> {
  return Number((await run(sql, params)).rows[0].n);
}
async function snapshot(): Promise<string> {
  const tables = ["Note", "MoneyAccount", "MoneyMovement", "Communication", "EmailAccount", "Task", "Membership"];
  const out: unknown[] = [];
  for (const t of tables) {
    out.push((await run(`SELECT row_to_json(x)::text AS j FROM "${t}" x WHERE "organizationId" IN ($1,$2) ORDER BY "id"`, [O1, O2])).rows.map((r) => r.j));
  }
  out.push((await run(`SELECT row_to_json(x)::text AS j FROM "User" x WHERE "id" IN ($1,$2) ORDER BY "id"`, [U, V])).rows.map((r) => r.j));
  return JSON.stringify(out);
}

beforeAll(async () => {
  await owner.connect();
  await run(`SET row_security = off`).catch(() => undefined);
  for (const o of [O1, O2]) await run(`INSERT INTO "Organization"("id","name","updatedAt") VALUES ($1,$1,now())`, [o]);
  for (const u of [U, V]) await run(`INSERT INTO "User"("id","name","email","isActive","updatedAt") VALUES ($1,$1,$1||'@t.it',true,now())`, [u]);
  for (const [u, o] of [[U, O1], [V, O1]] as const) {
    await run(`INSERT INTO "Membership"("id","organizationId","userId","updatedAt") VALUES ($1,$2,$3,now())`, [`m-${u}-${o}`, o, u]);
  }
  const note = (n: string, org: string, pub: boolean) =>
    run(`INSERT INTO "Note"("id","organizationId","authorId","content","isPublic","updatedAt") VALUES ($1,$2,$3,'x',$4,now())`, [id(n), org, U, pub]);
  await note("n-priv", O1, false);
  await note("n-pub", O1, true);
  await note("n-o2", O2, false);
  await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","ownerUserId","updatedAt") VALUES ($1,$2,'p',$3,now())`, [id("acc-p"), O1, U]);
  await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","initialBalance","updatedAt") VALUES ($1,$2,'c',100,now())`, [id("acc-c"), O1]);
  await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","ownerUserId","updatedAt") VALUES ($1,$2,'p2',$3,now())`, [id("acc-o2"), O2, U]);
  await run(`INSERT INTO "MoneyMovement"("id","organizationId","fromAccountId","toAccountId","amount","updatedAt") VALUES ($1,$2,$3,$4,10,now())`, [id("mv-mixed"), O1, id("acc-p"), id("acc-c")]);
  await run(`INSERT INTO "MoneyMovement"("id","organizationId","fromAccountId","amount","updatedAt") VALUES ($1,$2,$3,10,now())`, [id("mv-own"), O1, id("acc-p")]);
  await run(`INSERT INTO "MoneyMovement"("id","organizationId","fromAccountId","amount","updatedAt") VALUES ($1,$2,$3,10,now())`, [id("mv-o2"), O2, id("acc-o2")]);
  await run(
    `INSERT INTO "EmailAccount"("id","organizationId","userId","label","emailAddress","encryptedPassword","updatedAt") VALUES ($1,$2,$3,'l',$4,'x',now())`,
    [id("ea-u"), O1, U, `${U}@mail.it`],
  );
  const mail = (n: string, org: string) =>
    run(
      `INSERT INTO "Communication"("id","organizationId","kind","body","occurredAt","fromAddress","toAddresses","updatedAt") VALUES ($1,$2,'email','b',now(),'ext@y.it',$3,now())`,
      [id(n), org, `${U}@mail.it`],
    );
  await mail("c-un", O1);
  await mail("c-o2", O2);
  const task = (n: string, org: string, assigned: string | null) =>
    run(`INSERT INTO "Task"("id","organizationId","code","title","ownerId","assignedToId","updatedAt") VALUES ($1,$2,$1,'t',$3,$4,now())`, [id(n), org, U, assigned]);
  await run(`INSERT INTO "FileFolder"("id","organizationId","createdById","name","isPublic","updatedAt") VALUES ($1,$2,$3,'f',false,now())`, [id("ff"), O1, U]);
  await run(
    `INSERT INTO "Attachment"("id","organizationId","folderId","fileName","storageBackend","storageKey","fileSize","mimeType") VALUES ($1,$2,$3,'a.txt','local',$4,1,'text/plain')`,
    [id("att"), O1, id("ff"), `org/${O1}/${id("file")}.txt`],
  );
  // Righe toccate da due voci: un movimento con due lati personali (null_side due volte), una sottocartella condivisa con lui
  // dentro il suo albero privato (null_side poi delete), una nota di un collega condivisa con lui dentro la sua cartella privata.
  await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","ownerUserId","updatedAt") VALUES ($1,$2,'p3',$3,now())`, [id("acc-p2"), O1, U]);
  await run(
    `INSERT INTO "MoneyMovement"("id","organizationId","fromAccountId","toAccountId","clientId","amount","updatedAt") VALUES ($1,$2,$3,$4,'cliente-libero',10,now())`,
    [id("mv-two"), O1, id("acc-p"), id("acc-p2")],
  );
  await run(`INSERT INTO "NoteFolder"("id","organizationId","createdById","name","isPublic","updatedAt") VALUES ($1,$2,$3,'f',false,now())`, [id("nf-priv"), O1, U]);
  await run(
    `INSERT INTO "NoteFolder"("id","organizationId","createdById","name","isPublic","allowedViewerIds","parentId","updatedAt") VALUES ($1,$2,$3,'f',false,$4,$5,now())`,
    [id("nf-sub"), O1, V, [U], id("nf-priv")],
  );
  await run(
    `INSERT INTO "Note"("id","organizationId","authorId","content","isPublic","allowedViewerIds","folderId","updatedAt") VALUES ($1,$2,$3,'x',false,$4,$5,now())`,
    [id("n-col"), O1, V, [U, V], id("nf-priv")],
  );
  await task("t-priv", O1, null);
  await task("t-assigned", O1, V);
  await task("t-o2", O2, null);
});

afterAll(async () => {
  for (const t of ["Attachment", "FileFolder", "NoteFolder", "Task", "Communication", "EmailAccount", "MoneyMovement", "MoneyAccount", "Note", "Membership"]) {
    await run(`DELETE FROM "${t}" WHERE "organizationId" IN ($1,$2)`, [O1, O2]).catch(() => undefined);
  }
  await run(`DELETE FROM "PendingStorageOp" WHERE "key" LIKE $1`, [`%${s}%`]).catch(() => undefined);
  await run(`DELETE FROM "User" WHERE "id" IN ($1,$2)`, [U, V]).catch(() => undefined);
  await run(`DELETE FROM "Organization" WHERE "id" IN ($1,$2)`, [O1, O2]).catch(() => undefined);
  await owner.end();
  await disconnectDb();
});

describe("applyMemberExit", () => {
  it("un errore a meta' lascia tutto com'era (atomicita')", async () => {
    const before = await snapshot();
    await expect(
      platformDb.$transaction(async (tx) => {
        await applyMemberExit(tx, { userId: U, organizationId: O1 });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await snapshot()).toBe(before);
  });

  it("applica il registro: dati personali via, righe dell'azienda ai loro posti, altra azienda intatta", async () => {
    const result = await platformDb.$transaction((tx) => applyMemberExit(tx, { userId: U, organizationId: O1 }));
    expect(Object.keys(result.counts).length).toBeGreaterThan(0);
    // I file delle righe cancellate tornano al chiamante.
    expect(result.storageKeys).toContain(`org/${O1}/${id("file")}.txt`);
    expect(await count(`SELECT count(*) AS n FROM "Attachment" WHERE "id" = $1`, [id("att")])).toBe(0);

    // Prova del contratto: nessun where del registro trova ancora righe per lui.
    const left: string[] = [];
    for (const [key, rule] of Object.entries(MEMBER_EXIT_RULES)) {
      if (!rule.where || rule.action === "keep" || rule.action === "anonymize") continue;
      const cast = rule.where.includes("$2") ? "" : " AND $2::text IS NOT NULL";
      const n = await count(`SELECT count(*) AS n FROM "${tableOf(key)}" WHERE ${rule.where}${cast}`, [U, O1]);
      if (n > 0) left.push(`${key}: ${n}`);
    }
    expect(left).toEqual([]);

    // Le righe dell'azienda restano.
    expect(await count(`SELECT count(*) AS n FROM "Note" WHERE "id" = $1`, [id("n-priv")])).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM "Note" WHERE "id" = $1`, [id("n-pub")])).toBe(1);
    expect(await count(`SELECT count(*) AS n FROM "Task" WHERE "id" = $1`, [id("t-priv")])).toBe(0);
    const assigned = (await run(`SELECT "ownerId", "assignedToId" FROM "Task" WHERE "id" = $1`, [id("t-assigned")])).rows[0];
    expect(assigned).toEqual({ ownerId: V, assignedToId: V });
    const mixed = (await run(`SELECT "fromAccountId", "toAccountId" FROM "MoneyMovement" WHERE "id" = $1`, [id("mv-mixed")])).rows[0];
    expect(mixed).toEqual({ fromAccountId: null, toAccountId: id("acc-c") });
    expect(await count(`SELECT count(*) AS n FROM "MoneyMovement" WHERE "id" = $1`, [id("mv-own")])).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM "MoneyAccount" WHERE "id" = $1`, [id("acc-p")])).toBe(0);
    expect(Number((await run(`SELECT "initialBalance" AS n FROM "MoneyAccount" WHERE "id" = $1`, [id("acc-c")])).rows[0].n)).toBe(100);
    expect(await count(`SELECT count(*) AS n FROM "Communication" WHERE "id" = $1`, [id("c-un")])).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM "EmailAccount" WHERE "id" = $1`, [id("ea-u")])).toBe(0);

    // Righe toccate da due voci: nessuna scrittura persa.
    const two = (await run(`SELECT "fromAccountId", "toAccountId" FROM "MoneyMovement" WHERE "id" = $1`, [id("mv-two")])).rows[0];
    expect(two).toEqual({ fromAccountId: null, toAccountId: null });
    expect(await count(`SELECT count(*) AS n FROM "NoteFolder" WHERE "id" IN ($1,$2)`, [id("nf-priv"), id("nf-sub")])).toBe(0);
    const col = (await run(`SELECT "folderId", "allowedViewerIds" FROM "Note" WHERE "id" = $1`, [id("n-col")])).rows[0];
    expect(col).toEqual({ folderId: null, allowedViewerIds: [V] });

    // Membership tolta, utente anonimizzato.
    expect(await count(`SELECT count(*) AS n FROM "Membership" WHERE "userId" = $1 AND "organizationId" = $2`, [U, O1])).toBe(0);
    const user = (await run(`SELECT "name", "email", "erasedFromOrganizationId" FROM "User" WHERE "id" = $1`, [U])).rows[0];
    expect(user).toEqual({ name: "Ex membro", email: `ex-${U}@invalid`.toLowerCase(), erasedFromOrganizationId: O1 });

    // Niente toccato nell altra azienda (righe di U senza membership: con una membership altrove eraseUser non anonimizza, vedi 13a-ii).
    for (const [t, k] of [["Note", "n-o2"], ["Task", "t-o2"], ["MoneyAccount", "acc-o2"], ["MoneyMovement", "mv-o2"], ["Communication", "c-o2"]] as const) {
      expect(await count(`SELECT count(*) AS n FROM "${t}" WHERE "id" = $1 AND "organizationId" = $2`, [id(k), O2]), t).toBe(1);
    }
  });
});
