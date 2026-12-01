import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import type { AuthUser } from "@/lib/permissions";
import { newCuid } from "@/tests/integration/cuid";
import { cleanExportFixtures, seedExportFixtures, seedPrivacyFixtures, type PrivacyFixtures, type SeedResult } from "@/tests/integration/export-seed";
import { readZip } from "@/tests/helpers/zip";
import { cleanupExports, runExportJob } from "./export.job";
import * as repo from "./export.repository";
import { getLatestExport } from "./export.service";
import { scratchName } from "./export.scratch";
import { planTables, type TablePlan } from "./export.tables";

/**
 * Il job dell'esportazione per intero, su due aziende, con lo storage su una
 * cartella temporanea (mai S3). Servono `DATABASE_URL`, `DATABASE_URL_EXPORT` e
 * `PG_BIN_DIR`: se mancano il test FALLISCE.
 */
const env = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} mancante: il test del job non si salta in silenzio`);
  return v;
};

const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
let plan: TablePlan[] = [];
let seed: SeedResult;
let fx: PrivacyFixtures;
let tmp = "";
let work = "";
let storage: LocalFileStorageProvider;
let A = "";
let B = "";
const savedTmpDir = process.env.HUB_EXPORT_TMP_DIR;

const ownerOf = (id: string): AuthUser => ({ id, role: "owner", isActive: true, via: "ui" }) as AuthUser;

async function newJob(org: string, userId: string) {
  const job = await withOrganization(org, () => repo.createQueued(userId));
  if (!job) throw new Error("job non creato");
  return job;
}

async function rowOf(id: string) {
  const { rows } = await owner.query(`SELECT * FROM "ExportJob" WHERE id = $1`, [id]);
  return rows[0];
}

async function scratchDatabases(): Promise<string[]> {
  const { rows } = await owner.query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname LIKE 'hub\\_export\\_%'`);
  return rows.map((r) => r.datname);
}

async function notificationsOf(jobId: string) {
  const { rows } = await owner.query(`SELECT * FROM "Notification" WHERE "entityId" = $1`, [jobId]);
  return rows;
}

async function auditOf(jobId: string) {
  const { rows } = await owner.query(`SELECT action, "userId", "organizationId", before, after FROM "AuditLog" WHERE "entityId" = $1 ORDER BY "createdAt"`, [jobId]);
  return rows;
}

/** Il job, finito: libera l'unico slot attivo dell'azienda anche se un test non lo porta in fondo. */
async function failLeftovers() {
  await owner.query(`UPDATE "ExportJob" SET status = 'failed' WHERE "organizationId" = ANY($1) AND status IN ('queued','running')`, [[A, B]]);
}

beforeAll(async () => {
  env("DATABASE_URL_EXPORT");
  env("PG_BIN_DIR");
  tmp = await mkdtemp(path.join(tmpdir(), "qb-job-int-"));
  work = path.join(tmp, "work");
  await mkdir(work, { recursive: true });
  process.env.HUB_EXPORT_TMP_DIR = work;
  storage = new LocalFileStorageProvider(path.join(tmp, "store"));
  await owner.connect();
  plan = await planTables(owner);
  seed = await seedExportFixtures(owner, plan);
  fx = await seedPrivacyFixtures(owner, seed);
  A = seed.orgA;
  B = seed.orgB;
  // Il richiedente (O) deve esistere come utente: la notifica e l'audit lo nominano.
  await storage.put(`org/${B}/files/ok.pdf`, Buffer.from("contenuto-ok"));
  const prefix = seed.prefix;
  await owner.query(`UPDATE "Attachment" SET "storageKey" = $2 WHERE id = $1`, [`${prefix}-Attachment-b`, `org/${B}/files/ok.pdf`]);
}, 300_000);

afterAll(async () => {
  await failLeftovers().catch(() => undefined);
  await owner.query(`DELETE FROM "AuditLog" WHERE "organizationId" = ANY($1)`, [[A, B]]).catch(() => undefined);
  await owner.query(`DELETE FROM "ExportJob" WHERE "organizationId" = ANY($1)`, [[A, B]]).catch(() => undefined);
  await cleanExportFixtures(owner, seed, plan).catch(() => undefined);
  await owner.end();
  if (savedTmpDir === undefined) delete process.env.HUB_EXPORT_TMP_DIR;
  else process.env.HUB_EXPORT_TMP_DIR = savedTmpDir;
  await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
}, 120_000);

describe("runExportJob", () => {
  it("percorso felice: ready, archivio nello storage, notifica, audit, niente di temporaneo", async () => {
    const before = new Set(await scratchDatabases());
    const job = await newJob(B, fx.O);
    await runExportJob(job.id, { organizationId: B, storage });

    const row = await rowOf(job.id);
    expect(row.error).toBeNull();
    expect(row.status).toBe("ready");
    expect(row.archiveKey).toBe(`org/${B}/exports/${job.id}.zip`);
    expect(Number(row.archiveSize)).toBeGreaterThan(0);
    const days = (new Date(row.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6);
    expect(days).toBeLessThan(8);
    expect(row.fileCount).toBeGreaterThan(0);
    expect(row.tableCounts).toBeTruthy();

    // Le righe private di M1 non sono entrate: i conteggi stanno in `exclusions`.
    expect(row.exclusions.total).toBeGreaterThan(0);
    expect(row.exclusions.byTable.Note).toBeGreaterThan(0);

    // La notifica va a chi ha chiesto, e basta, e non contiene contenuti.
    const notes = await notificationsOf(job.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ userId: fx.O, type: "export_ready", organizationId: B, url: "/dashboard/impostazioni#esportazione" });
    expect(notes[0].title).toBe("Il tuo archivio è pronto");
    expect(notes[0].snippet).toMatch(/Non sono inclusi \d+ elementi privati di altri membri/);
    expect(JSON.stringify(notes[0])).not.toContain(fx.secret);

    const audit = await auditOf(job.id);
    expect(audit.map((a) => a.action)).toContain("organization.export.completed");
    for (const a of audit) {
      expect(a.organizationId).toBe(B);
      expect(a.before ?? null).toBeNull();
      expect(a.after ?? null).toBeNull();
    }

    // Lo zip e' nello storage, con manifest, dump e il file di B, e nessun segreto di M1.
    const zip = path.join(tmp, "scaricato.zip");
    await pipeline(await storage.getStream(row.archiveKey), createWriteStream(zip));
    const names = (await readZip(zip)).map((e) => e.name);
    expect(names.slice(0, 3)).toEqual(["manifest.json", "dump.backup", "files/"]);
    expect(names).toContain("files/org/default-organization/files/ok.pdf");
    expect(names.some((n) => n.includes(A) || n.includes(B))).toBe(false);

    // Niente di temporaneo: nessuna cartella, nessun database nuovo.
    expect((await readdir(work)).filter((n) => n.startsWith("qb-export-"))).toEqual([]);
    expect((await scratchDatabases()).filter((d) => !before.has(d))).toEqual([]);
  }, 300_000);

  // Senza il ruolo app (superuser, nessuna RLS) l'utente senza membership viaggerebbe e il controllo del dump lo fermerebbe: la prova ha senso solo con la policy.
  it.skipIf(!process.env.DATABASE_URL_APP?.trim())(
    "una valutazione di colloquio di un ex membro non ferma l'esportazione: ready, la riga c'e', l'utente no",
    async () => {
      const exMember = newCuid();
      const ratingId = `${seed.prefix}-InterviewRating-ex`;
      await owner.query(`INSERT INTO "User" ("id", "name", "email", "updatedAt") VALUES ($1, 'Ex Valutatore', $2, now())`, [exMember, `${exMember}@test.local`]);
      await owner.query(
        `INSERT INTO "InterviewRating" ("id", "organizationId", "interviewId", "userId", "score", "updatedAt") VALUES ($1, $2, $3, $4, 4, now())`,
        [ratingId, B, `${seed.prefix}-Interview-b`, exMember],
      );
      try {
        const job = await newJob(B, fx.O);
        await runExportJob(job.id, { organizationId: B, storage });
        const row = await rowOf(job.id);
        expect(row.error).toBeNull();
        expect(row.status).toBe("ready");
        expect(row.tableCounts.InterviewRating).toBeGreaterThanOrEqual(2);
      } finally {
        await owner.query(`DELETE FROM "InterviewRating" WHERE "id" = $1`, [ratingId]);
        await owner.query(`DELETE FROM "User" WHERE "id" = $1`, [exMember]);
      }
    },
    300_000,
  );

  it("(a) pg_dump che fallisce: failed con un errore leggibile, notifica, temporaneo rimosso", async () => {
    const empty = await mkdtemp(path.join(tmp, "nobin-"));
    const saved = process.env.PG_BIN_DIR;
    const before = new Set(await scratchDatabases());
    const job = await newJob(B, fx.O);
    process.env.PG_BIN_DIR = empty;
    try {
      await runExportJob(job.id, { organizationId: B, storage });
    } finally {
      process.env.PG_BIN_DIR = saved;
    }
    const row = await rowOf(job.id);
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/Errore imprevisto/);
    expect(row.error).not.toMatch(/ENOENT|\\|node_modules/);
    expect(row.archiveKey).toBeNull();
    const notes = await notificationsOf(job.id);
    expect(notes.map((n) => n.type)).toEqual(["export_failed"]);
    expect(notes[0].title).toBe("L'esportazione non è riuscita");
    expect((await auditOf(job.id)).map((a) => a.action)).toContain("organization.export.failed");
    expect((await readdir(work)).filter((n) => n.startsWith("qb-export-"))).toEqual([]);
    expect((await scratchDatabases()).filter((d) => !before.has(d))).toEqual([]);
  }, 300_000);

  it("(b) un file mancante: ready con un'avvertenza che lo nomina", async () => {
    const prefix = seed.prefix;
    const key = `org/${B}/files/manca-davvero.pdf`;
    await owner.query(`UPDATE "Attachment" SET "storageKey" = $2 WHERE id = $1`, [fx.ids.attFileRoot, key]);
    const job = await newJob(B, fx.O);
    await runExportJob(job.id, { organizationId: B, storage });
    const row = await rowOf(job.id);
    expect(row.status).toBe("ready");
    expect(row.warnings.some((w: { kind: string; key?: string }) => w.kind === "missing_file" && w.key === key)).toBe(true);
    expect(prefix).toBeTruthy();
  }, 300_000);

  it("(c) azienda bloccata: ogni altra scrittura di dominio e' rifiutata e il job riesce lo stesso", async () => {
    const tables = plan.filter((p) => p.kind === "organization" && !["ExportJob", "AuditLog", "Notification"].includes(p.table));
    await owner.query(`
      CREATE OR REPLACE FUNCTION zexp_locked() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF current_database() = TG_ARGV[1] AND (to_jsonb(COALESCE(NEW, OLD)) ->> 'organizationId') = TG_ARGV[0] THEN
          RAISE EXCEPTION 'azienda bloccata: scrittura rifiutata';
        END IF;
        RETURN COALESCE(NEW, OLD);
      END $$`);
    // Solo nel database vero: lo schema del temporaneo e' un dump di questo e ne copierebbe i trigger.
    const mainDb = (await owner.query<{ d: string }>(`SELECT current_database() AS d`)).rows[0].d;
    for (const { table } of tables) {
      await owner.query(
        `CREATE TRIGGER zexp_locked BEFORE INSERT OR UPDATE OR DELETE ON "${table}" FOR EACH ROW EXECUTE FUNCTION zexp_locked('${B}', '${mainDb}')`,
      );
    }
    try {
      // La prova che il blocco c'e': una scrittura di dominio su B e' rifiutata.
      await expect(owner.query(`UPDATE "Attachment" SET "storageKey" = "storageKey" WHERE "organizationId" = $1`, [B])).rejects.toThrow(/azienda bloccata/);
      const job = await newJob(B, fx.O);
      await runExportJob(job.id, { organizationId: B, storage });
      const row = await rowOf(job.id);
      expect(row.error).toBeNull();
      expect(row.status).toBe("ready");
      expect((await notificationsOf(job.id)).map((n) => n.type)).toEqual(["export_ready"]);
    } finally {
      await owner.query(`DROP FUNCTION zexp_locked() CASCADE`);
    }
  }, 300_000);

  it("(c2) con la guardia di blocco vera (prova scaduta e sospesa) l'esportazione riesce lo stesso", async () => {
    // Le aziende del seed nascono da SQL, senza abbonamento: se ne crea uno per la prova e si toglie alla fine.
    const plan = await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } });
    const lock = async (status: "trial" | "suspended") => {
      const data = { status, trialEndsAt: new Date(Date.now() - 86_400_000), currentPeriodEndsAt: null };
      await platformDb.subscription.upsert({
        where: { organizationId: B },
        create: { organizationId: B, planId: plan.id, ...data },
        update: data,
      });
      invalidateEntitlements(B);
    };
    try {
      for (const status of ["trial", "suspended"] as const) {
        await lock(status);
        const job = await newJob(B, fx.O);
        await runExportJob(job.id, { organizationId: B, storage });
        const row = await rowOf(job.id);
        expect(row.error).toBeNull();
        expect(row.status).toBe("ready");
      }
    } finally {
      await platformDb.subscription.deleteMany({ where: { organizationId: B } });
      invalidateEntitlements(B);
    }
  }, 300_000);

  it("(d) un solo job attivo per azienda", async () => {
    await failLeftovers();
    const first = await newJob(B, fx.O);
    expect(await withOrganization(B, () => repo.createQueued(fx.O))).toBeNull();
    // L'altra azienda non ne e' toccata.
    const other = await newJob(A, seed.userA);
    expect(other.id).not.toBe(first.id);
    expect((await withOrganization(B, () => repo.findActive()))?.id).toBe(first.id);
    await failLeftovers();
    expect(await withOrganization(B, () => repo.createQueued(fx.O))).not.toBeNull();
    await failLeftovers();
  });

  it("l'utente di B non vede i job di A", async () => {
    const jobA = await newJob(A, seed.userA);
    await owner.query(`UPDATE "ExportJob" SET status = 'failed' WHERE id = $1`, [jobA.id]);
    const seenByB = await withOrganization(B, () => getLatestExport(ownerOf(fx.O)));
    expect(seenByB?.id).not.toBe(jobA.id);
    const seenByA = await withOrganization(A, () => getLatestExport(ownerOf(seed.userA)));
    expect(seenByA?.id).toBe(jobA.id);
  });
});

describe("gli id che non cambiano: i casi veri del server", () => {
  const DEFAULT_ORG = "default-organization";
  const LOCAL_OWNER = "local-owner";
  const created = { org: false, owner: false, members: [] as string[], users: [] as string[], jobs: [] as string[] };

  /** L'esportazione di `org` da `exporterId` arriva a `ready` e l'archivio e' scaricabile. */
  async function exportAndRead(org: string, exporterId: string) {
    const job = await newJob(org, exporterId);
    created.jobs.push(job.id);
    await runExportJob(job.id, { organizationId: org, storage });
    const row = await rowOf(job.id);
    expect(row.error).toBeNull();
    expect(row.status).toBe("ready");
    const zip = path.join(tmp, `caso-${job.id}.zip`);
    await pipeline(await storage.getStream(row.archiveKey), createWriteStream(zip));
    // L'importabilita' dell'archivio e' coperta dai test di integrazione dell'importazione (import.end-to-end.integration.test.ts).
    return zip;
  }

  const addUser = async (id: string) => {
    await owner.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Prova', $2, now())`, [id, `${id}@test.local`]);
    created.users.push(id);
  };

  beforeAll(async () => {
    // Su un database di prova pulito l'azienda e il suo owner potrebbero non esserci: si creano e si tolgono.
    const org = await owner.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'Azienda', now()) ON CONFLICT DO NOTHING`, [DEFAULT_ORG]);
    created.org = (org.rowCount ?? 0) > 0;
    // L'azienda creata qui deve avere il suo abbonamento, come ogni azienda vera (getEntitlements fallisce chiuso).
    if (created.org) {
      await owner.query(
        `INSERT INTO "Subscription" (id, "organizationId", "planId", status, "storageLimitBytesOverride", "userLimitOverride", "updatedAt")
         SELECT $1, $2, p.id, 'active', -1, -1, now() FROM "Plan" p WHERE p.key = 'team'`,
        [`sub-${DEFAULT_ORG}`, DEFAULT_ORG],
      );
    }
    const user = await owner.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Owner', 'local-owner@test.local', now()) ON CONFLICT DO NOTHING`, [LOCAL_OWNER]);
    created.owner = (user.rowCount ?? 0) > 0;
  }, 60_000);

  afterAll(async () => {
    await owner.query(`DELETE FROM "Membership" WHERE id = ANY($1)`, [created.members]).catch(() => undefined);
    await owner.query(`DELETE FROM "UserProfile" WHERE "userId" = ANY($1)`, [created.users]).catch(() => undefined);
    await owner.query(`DELETE FROM "AuditLog" WHERE "entityId" = ANY($1)`, [created.jobs]).catch(() => undefined);
    await owner.query(`DELETE FROM "Notification" WHERE "entityId" = ANY($1)`, [created.jobs]).catch(() => undefined);
    await owner.query(`DELETE FROM "ExportJob" WHERE id = ANY($1)`, [created.jobs]).catch(() => undefined);
    await owner.query(`DELETE FROM "User" WHERE id = ANY($1)`, [created.users]).catch(() => undefined);
    if (created.owner) await owner.query(`DELETE FROM "User" WHERE id = $1`, [LOCAL_OWNER]).catch(() => undefined);
    if (created.org) {
      await owner.query(`DELETE FROM "Subscription" WHERE "organizationId" = $1`, [DEFAULT_ORG]).catch(() => undefined);
      await owner.query(`DELETE FROM "Organization" WHERE id = $1`, [DEFAULT_ORG]).catch(() => undefined);
    }
  }, 60_000);

  it("(a) default-organization esportata da local-owner: nulla cambia, ready", async () => {
    // Come sul server: local-owner e' owner di default-organization. Con la policy su User, senza membership
    // non entrerebbe nell'archivio. Lo e' solo in questo caso: in (b) e' "un altro utente", fuori dall'azienda.
    // Idempotente: se la membership c'e' gia' (per esempio da seed:admin) resta com'e', e il test non la toglie.
    const membershipId = newCuid();
    const inserted = await owner.query(
      `INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'owner', now())
       ON CONFLICT ("organizationId", "userId") DO NOTHING RETURNING id`,
      [membershipId, DEFAULT_ORG, LOCAL_OWNER],
    );
    // Entra in created.members solo se l'ha scritta il test: l'afterAll la toglie e quella del seed resta.
    if ((inserted.rowCount ?? 0) > 0) created.members.push(membershipId);
    let testError: unknown;
    try {
      await exportAndRead(DEFAULT_ORG, LOCAL_OWNER);
    } catch (error) {
      testError = error;
    }
    // Audit e notifica del job citano local-owner con una FK: senza la membership non viaggerebbero piu'.
    // Ogni DELETE e' indipendente e non copre l'errore del test; quelli di pulizia si rilanciano dopo.
    const cleanupErrors: unknown[] = [];
    for (const [sql, param] of [
      [`DELETE FROM "AuditLog" WHERE "entityId" = ANY($1)`, created.jobs],
      [`DELETE FROM "Notification" WHERE "entityId" = ANY($1)`, created.jobs],
      [`DELETE FROM "ExportJob" WHERE id = ANY($1)`, created.jobs],
      [`DELETE FROM "Membership" WHERE id = ANY($1)`, created.members],
    ] as const) {
      await owner.query(sql, [param]).catch((error: unknown) => cleanupErrors.push(error));
    }
    if (testError) throw testError;
    if (cleanupErrors.length > 0) throw cleanupErrors[0];
  }, 600_000);

  it("(b) default-organization esportata da un owner cuid, con local-owner che e' un altro utente", async () => {
    const user = newCuid();
    await addUser(user);
    const membershipId = newCuid();
    await owner.query(
      `INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'owner', now())`,
      [membershipId, DEFAULT_ORG, user],
    );
    created.members.push(membershipId);
    await exportAndRead(DEFAULT_ORG, user);
  }, 600_000);

  it("(c) azienda cuid ed esportatore cuid, con una firma sotto users/<id>/", async () => {
    const key = `org/${B}/users/${fx.O}/signature-1.png`;
    await storage.put(key, Buffer.from("firma-owner"));
    await owner.query(
      `INSERT INTO "UserProfile" (id, "userId", "updatedAt", "signatureStorageKey", "signatureMimeType") VALUES ($1, $2, now(), $3, 'image/png')`,
      [newCuid(), fx.O, key],
    );
    const zip = await exportAndRead(B, fx.O);
    const names = (await readZip(zip)).map((e) => e.name);
    expect(names).toContain(`files/org/${DEFAULT_ORG}/users/${LOCAL_OWNER}/signature-1.png`);
    expect(names.some((n) => n.includes(fx.O))).toBe(false);
  }, 600_000);

  it("(d) azienda cuid esportata da local-owner, che ne e' owner", async () => {
    // Un esportatore deve essere owner dell'azienda: la membership lo porta nell'archivio.
    await owner.query(
      `INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, 'owner', now())`,
      [newCuid(), B, LOCAL_OWNER],
    );
    await exportAndRead(B, LOCAL_OWNER);
  }, 600_000);
});

describe("cleanupExports", () => {
  it("segna failed i job fermi, toglie database e cartelle orfani, scade e cancella gli archivi", async () => {
    await failLeftovers();
    // ISO in UTC: le colonne sono `timestamp` senza fuso e Prisma le scrive in UTC.
    const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();

    const key = `org/${B}/exports/scaduto.zip`;
    await storage.put(key, Buffer.from("zip"));
    const expired = await newJob(B, fx.O);
    await owner.query(`UPDATE "ExportJob" SET status = 'ready', "archiveKey" = $2, "expiresAt" = $3 WHERE id = $1`, [expired.id, key, hours(1)]);

    const stuck = await newJob(B, fx.O);
    await owner.query(`UPDATE "ExportJob" SET status = 'running', "startedAt" = $2 WHERE id = $1`, [stuck.id, hours(3)]);
    const young = await newJob(A, seed.userA);
    await owner.query(`UPDATE "ExportJob" SET status = 'running', "startedAt" = $2 WHERE id = $1`, [young.id, hours(0.1)]);

    const orphanDb = "hub_export_zzorfano1";
    await owner.query(`DROP DATABASE IF EXISTS ${orphanDb}`);
    await owner.query(`CREATE DATABASE ${orphanDb} OWNER hub_export`);
    const orphanDir = path.join(work, "qb-export-orfano1");
    await mkdir(orphanDir, { recursive: true });


    const result = await cleanupExports({ storage });
    expect(result.failedJobs).toBeGreaterThanOrEqual(1);
    expect(result.expiredJobs).toBeGreaterThanOrEqual(1);
    expect(result.droppedDatabases).toBeGreaterThanOrEqual(1);

    const stuckRow = await rowOf(stuck.id);
    expect(stuckRow.status).toBe("failed");
    expect(stuckRow.error).toMatch(/interrotto dal riavvio/);
    expect((await notificationsOf(stuck.id)).map((n) => n.type)).toEqual(["export_failed"]);
    expect((await rowOf(young.id)).status).toBe("running"); // giovane: non si tocca
    expect(await scratchDatabases()).not.toContain(orphanDb);
    expect((await readdir(work)).includes("qb-export-orfano1")).toBe(false);
    expect((await rowOf(expired.id)).status).toBe("expired");
    await expect(storage.get(key)).rejects.toThrow();

    // All'avvio nessun job puo' essere in corso: anche quello giovane e' interrotto.
    const startup = await cleanupExports({ storage, onStartup: true });
    expect(startup.failedJobs).toBeGreaterThanOrEqual(1);
    expect((await rowOf(young.id)).status).toBe("failed");
  }, 120_000);
  it("la pulizia di una richiesta tocca solo l'azienda di chi chiede; l'avvio tutte", async () => {
    await failLeftovers();
    const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
    const finishedA = await newJob(A, seed.userA);
    await owner.query(`UPDATE "ExportJob" SET status = 'failed' WHERE id = $1`, [finishedA.id]);
    const stuckA = await newJob(A, seed.userA);
    await owner.query(`UPDATE "ExportJob" SET status = 'running', "startedAt" = $2 WHERE id = $1`, [stuckA.id, hours(3)]);
    const dbOfA = scratchName(finishedA.id);
    const foreignDb = "hub_export_zzestraneo1";
    for (const db of [dbOfA, foreignDb]) {
      await owner.query(`DROP DATABASE IF EXISTS ${db}`);
      await owner.query(`CREATE DATABASE ${db} OWNER hub_export`);
    }

    // Una richiesta di B: niente delle altre aziende, nemmeno un job fermo da 3 ore o un loro database.
    await cleanupExports({ organizationId: B, storage });
    expect((await rowOf(stuckA.id)).status).toBe("running");
    expect(await scratchDatabases()).toEqual(expect.arrayContaining([dbOfA, foreignDb]));
    // La stessa pulizia, con l'azienda A, toglie il database dei suoi job e non quello senza job.
    await cleanupExports({ organizationId: A, storage });
    expect((await rowOf(stuckA.id)).status).toBe("failed");
    const left = await scratchDatabases();
    expect(left).not.toContain(dbOfA);
    expect(left).toContain(foreignDb);
    // L'avvio le fa tutte.
    await cleanupExports({ storage, onStartup: true });
    expect(await scratchDatabases()).not.toContain(foreignDb);
  }, 120_000);

  it("un queued mai partito (oltre 10 minuti) non blocca una nuova richiesta; uno recente si", async () => {
    await failLeftovers();
    const minutes = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
    const dead = await newJob(B, fx.O);
    await owner.query(`UPDATE "ExportJob" SET "createdAt" = $2 WHERE id = $1`, [dead.id, minutes(11)]);
    await cleanupExports({ organizationId: B, storage });
    const deadRow = await rowOf(dead.id);
    expect(deadRow.status).toBe("failed");
    expect(deadRow.error).toMatch(/non è partita, riprova/);
    const fresh = await newJob(B, fx.O); // passa subito
    await owner.query(`UPDATE "ExportJob" SET "createdAt" = $2 WHERE id = $1`, [fresh.id, minutes(1)]);
    await cleanupExports({ organizationId: B, storage });
    expect((await rowOf(fresh.id)).status).toBe("queued");
    expect(await withOrganization(B, () => repo.createQueued(fx.O))).toBeNull();
    expect((await withOrganization(B, () => repo.findActive()))?.id).toBe(fresh.id);
    await failLeftovers();
  }, 120_000);
});
