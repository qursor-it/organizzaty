import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER_REFERENCE_COLUMNS } from "../exports/export.user-refs";
import { MEMBER_EXIT_RULES } from "./member-exit.rules";

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
beforeAll(async () => {
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
});

/** Tabella a cui si applica il where di una voce: "Padre/Figlio" -> Figlio, "T.c" -> T. */
const tableOf = (key: string) => (key.includes("/") ? key.split("/")[1]! : key.split(".")[0]!);

describe("MEMBER_EXIT_RULES sul catalogo", () => {
  it("nessuna voce cita una tabella o una colonna inesistente", async () => {
    const { rows } = await owner.query<{ t: string; c: string }>(
      `SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = 'public'`,
    );
    const live = new Set(rows.flatMap((r) => [r.t, `${r.t}.${r.c}`]));
    const bad = Object.keys(MEMBER_EXIT_RULES).filter((k) => !k.split("/").every((p) => live.has(p)));
    expect(bad, `voci senza tabella o colonna: ${bad.join(", ")}`).toEqual([]);
  });

  it("ogni colonna con FK verso User, o di USER_REFERENCE_COLUMNS, o userId/ownerUserId/authorId ha la sua voce o una voce di riga esplicita", async () => {
    const fk = await owner.query<{ t: string; c: string }>(
      `SELECT k.conrelid::regclass::text AS t, a.attname AS c
         FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
        WHERE k.contype = 'f' AND k.confrelid = '"User"'::regclass`,
    );
    const named = await owner.query<{ t: string; c: string }>(
      `SELECT table_name AS t, column_name AS c FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name IN ('userId', 'ownerUserId', 'authorId')`,
    );
    const cols = new Set([
      ...fk.rows.map((r) => `${r.t.replaceAll('"', "")}.${r.c}`),
      ...named.rows.map((r) => `${r.t}.${r.c}`),
      ...USER_REFERENCE_COLUMNS,
    ]);
    const ownershipCols = new Set(["userId", "ownerUserId", "ownerId"]);
    const missing = [...cols].filter((col) => {
      if (col in MEMBER_EXIT_RULES) return false;
      const [t, c] = col.split(".") as [string, string];
      const row = MEMBER_EXIT_RULES[t];
      return !(row && row.action !== "keep" && ownershipCols.has(c));
    });
    expect(missing, `colonne utente senza voce di uscita: ${missing.join(", ")}`).toEqual([]);
  });

  it("ogni where compila (EXPLAIN con $1 e $2 di prova)", async () => {
    const bad: string[] = [];
    for (const [k, v] of Object.entries(MEMBER_EXIT_RULES)) {
      if (!v.where) continue;
      const cast = v.where.includes("$2") ? "" : " AND $2::text IS NOT NULL";
      try {
        await owner.query(`EXPLAIN SELECT 1 FROM "${tableOf(k)}" WHERE ${v.where}${cast}`, ["u", "o"]);
      } catch (e) {
        bad.push(`${k}: ${(e as Error).message}`);
      }
      if (v.to) {
        try {
          await owner.query(`EXPLAIN SELECT ${v.to} FROM "${tableOf(k)}" WHERE ${v.where}${cast}`, ["u", "o"]);
        } catch (e) {
          bad.push(`${k}.to: ${(e as Error).message}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("MEMBER_EXIT_RULES sui dati: due membri, due aziende", () => {
  const s = randomUUID().slice(0, 8);
  const id = (n: string) => `${n}-${s}`;
  const O1 = id("o1");
  const O2 = id("o2");
  const U = id("u");
  const V = id("v");
  const X = id("x");

  const run = (sql: string, params: unknown[] = []) => owner.query(sql, params);

  async function select(key: string): Promise<string[]> {
    const { rows } = await owner.query<{ id: string }>(
      `SELECT "id" FROM "${tableOf(key)}" WHERE ${MEMBER_EXIT_RULES[key]!.where!}${MEMBER_EXIT_RULES[key]!.where!.includes("$2") ? "" : " AND $2::text IS NOT NULL"}`,
      [U, O1],
    );
    return rows.map((r) => r.id).sort();
  }
  const ids = (...n: string[]) => n.map(id).sort();

  beforeAll(async () => {
    await run(`SET row_security = off`).catch(() => undefined);
    for (const o of [O1, O2]) await run(`INSERT INTO "Organization"("id","name","updatedAt") VALUES ($1,$1,now())`, [o]);
    for (const u of [U, V, X]) await run(`INSERT INTO "User"("id","name","email","isActive","updatedAt") VALUES ($1,$1,$1||'@t.it',$2,now())`, [u, u !== X]);
    for (const [u, o] of [[U, O1], [V, O1], [X, O1], [U, O2]] as const) {
      await run(`INSERT INTO "Membership"("id","organizationId","userId","updatedAt") VALUES ($1,$2,$3,now())`, [`m-${u}-${o}`, o, u]);
    }
    // Note: n-priv (si), n-pub (no), n-other (no), n-shared-to-him (no, ma allowedViewerIds null_side), n-shared-by-him (no), n-o2 (altra azienda, no)
    const note = (n: string, org: string, author: string, pub: boolean, viewers: string[]) =>
      run(
        `INSERT INTO "Note"("id","organizationId","authorId","content","isPublic","allowedViewerIds","updatedAt") VALUES ($1,$2,$3,'x',$4,$5,now())`,
        [id(n), org, author, pub, viewers],
      );
    await note("n-priv", O1, U, false, []);
    await note("n-pub", O1, U, true, []);
    await note("n-other", O1, V, false, []);
    await note("n-shared-to-him", O1, V, false, [U]);
    await note("n-shared-by-him", O1, U, false, [V]);
    await note("n-o2", O2, U, false, []);
    await note("n-in-folder", O1, V, true, []);
    await note("n-priv-in-folder", O1, U, false, []);
    for (const n of ["n-in-folder", "n-priv-in-folder"]) {
      await run(`UPDATE "Note" SET "folderId" = $2 WHERE "id" = $1`, [id(n), id("NoteFolder-priv")]);
    }
    // Cartelle di note e di file
    for (const t of ["NoteFolder", "FileFolder"]) {
      const folder = (n: string, org: string, by: string, pub: boolean) =>
        run(`INSERT INTO "${t}"("id","organizationId","createdById","name","isPublic","updatedAt") VALUES ($1,$2,$3,'f',$4,now())`, [
          id(`${t}-${n}`),
          org,
          by,
          pub,
        ]);
      await folder("priv", O1, U, false);
      await folder("pub", O1, U, true);
      await folder("other", O1, V, false);
      await folder("o2", O2, U, false);
      // sottocartella pubblica di un altro dentro una sua cartella privata: esce con lei
      await folder("sub", O1, V, true);
      await run(`UPDATE "${t}" SET "parentId" = $2 WHERE "id" = $1`, [id(`${t}-sub`), id(`${t}-priv`)]);
      // sottocartella pubblica sotto una cartella pubblica: resta
      await folder("pubsub", O1, V, true);
      await run(`UPDATE "${t}" SET "parentId" = $2 WHERE "id" = $1`, [id(`${t}-pubsub`), id(`${t}-pub`)]);
    }
    // Denaro: conto suo, conto aziendale, movimenti
    await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","ownerUserId","updatedAt") VALUES ($1,$2,'p',$3,now())`, [id("acc-p"), O1, U]);
    await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","updatedAt") VALUES ($1,$2,'c',now())`, [id("acc-c"), O1]);
    await run(`INSERT INTO "MoneyAccount"("id","organizationId","name","ownerUserId","updatedAt") VALUES ($1,$2,'p2',$3,now())`, [id("acc-o2"), O2, U]);
    const mov = (n: string, org: string, from: string | null, to: string | null) =>
      run(
        `INSERT INTO "MoneyMovement"("id","organizationId","fromAccountId","toAccountId","amount","updatedAt") VALUES ($1,$2,$3,$4,10,now())`,
        [id(n), org, from && id(from), to && id(to)],
      );
    await mov("mv-own", O1, "acc-p", null);
    await mov("mv-mixed", O1, "acc-p", "acc-c");
    await mov("mv-company", O1, "acc-c", "acc-c");
    await mov("mv-o2", O2, "acc-o2", null);
    // Email: la sua casella e' scollegata, quella del collega e' attiva
    await run(
      `INSERT INTO "EmailAccount"("id","organizationId","userId","label","emailAddress","encryptedPassword","deletedAt","updatedAt") VALUES ($1,$2,$3,'l',$4,'x',now(),now())`,
      [id("ea-u"), O1, U, `${id("u")}@mail.it`],
    );
    await run(
      `INSERT INTO "EmailAccount"("id","organizationId","userId","label","emailAddress","encryptedPassword","updatedAt") VALUES ($1,$2,$3,'l',$4,'x',now())`,
      [id("ea-v"), O1, V, `${id("v")}@mail.it`],
    );
    const mail = (n: string, org: string, to: string) =>
      run(
        `INSERT INTO "Communication"("id","organizationId","kind","body","occurredAt","fromAddress","toAddresses","updatedAt") VALUES ($1,$2,'email','b',now(),'ext@y.it',$3,now())`,
        [id(n), org, to],
      );
    await mail("c-only-him", O1, `${id("u")}@mail.it`);
    await mail("c-both", O1, `${id("u")}@mail.it, ${id("v")}@mail.it`);
    await mail("c-colleague", O1, `${id("v")}@mail.it`);
    await mail("c-o2", O2, `${id("u")}@mail.it`);
    // Task
    const task = (n: string, org: string, ownerId: string | null, assigned: string | null) =>
      run(`INSERT INTO "Task"("id","organizationId","code","title","ownerId","assignedToId","updatedAt") VALUES ($1,$2,$1,'t',$3,$4,now())`, [
        id(n),
        org,
        ownerId,
        assigned,
      ]);
    await task("t-priv", O1, U, null);
    await task("t-assigned", O1, U, V);
    await task("t-other", O1, V, null);
    await task("t-public", O1, null, null);
    await task("t-o2", O2, U, null);
    await task("t-ghost", O1, U, X);
    // Workspace privati: uno con un task assegnato a un utente non attivo (esce), uno con un task assegnato a un collega attivo (resta)
    for (const [w, assignee] of [["ws-ghost", X], ["ws-busy", V]] as const) {
      await run(`INSERT INTO "KanbanWorkspace"("id","organizationId","name","isPrivate","createdById","updatedAt") VALUES ($1,$2,'w',true,$3,now())`, [id(w), O1, U]);
      await task(`t-in-${w}`, O1, null, assignee);
      await run(`UPDATE "Task" SET "workspaceId" = $2 WHERE "id" = $1`, [id(`t-in-${w}`), id(w)]);
    }
  });

  afterAll(async () => {
    for (const t of ["Task", "KanbanWorkspace", "Communication", "EmailAccount", "MoneyMovement", "MoneyAccount", "Note", "NoteFolder", "FileFolder", "Membership"]) {
      await run(`DELETE FROM "${t}" WHERE "organizationId" IN ($1,$2)`, [O1, O2]).catch(() => undefined);
    }
    await run(`DELETE FROM "User" WHERE "id" IN ($1,$2,$3)`, [U, V, X]).catch(() => undefined);
    await run(`DELETE FROM "Organization" WHERE "id" IN ($1,$2)`, [O1, O2]).catch(() => undefined);
  });

  it("Note: privata sua si; pubblica, di un altro, condivisa da lui o con lui no; mai altre aziende", async () => {
    expect(await select("Note")).toEqual(ids("n-priv", "n-priv-in-folder"));
    // la nota pubblica di un collega in una sua cartella che esce resta, senza cartella
    expect(await select("Note.folderId")).toEqual(ids("n-in-folder"));
    expect(await select("Note.allowedViewerIds")).toEqual(ids("n-shared-to-him"));
  });

  it("Cartelle: solo le private sue, della sua azienda", async () => {
    // la sottocartella pubblica dentro la sua cartella privata esce con lei; quella sotto una pubblica resta
    expect(await select("NoteFolder")).toEqual(ids("NoteFolder-priv", "NoteFolder-sub"));
    expect(await select("FileFolder")).toEqual(ids("FileFolder-priv", "FileFolder-sub"));
    expect(await select("NoteFolder.parentId")).toEqual([]);
    expect(await select("FileFolder.parentId")).toEqual([]);
  });

  it("MoneyMovement: lato personale solo -> export_erase; un lato aziendale -> null_side e non export_erase", async () => {
    expect(await select("MoneyMovement")).toEqual(ids("mv-own"));
    expect(await select("MoneyMovement.fromAccountId")).toEqual(ids("mv-mixed"));
    expect(await select("MoneyMovement.toAccountId")).toEqual([]);
    expect(await select("MoneyAccount")).toEqual(ids("acc-p"));
  });

  it("Communication: casella scollegata si; vista anche da un collega attivo no; altra azienda no", async () => {
    expect(await select("Communication")).toEqual(ids("c-only-him"));
  });

  it("Task: privato non assegnato si; assegnato a un collega transfer; altri e altre aziende no", async () => {
    // l'assegnatario disattivato non puo' ricevere il task: esce (t-ghost)
    expect(await select("KanbanWorkspace")).toEqual(ids("ws-ghost"));
    expect(await select("Task")).toEqual(ids("t-priv", "t-ghost", "t-in-ws-ghost"));
    expect(await select("Task.ownerId")).toEqual(ids("t-assigned"));
  });
});
