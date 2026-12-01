import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createScratchDatabase, type ScratchDatabase } from "./export.scratch";
import {
  applyArchiveRules,
  assertSecretsClassified,
  classifyTextColumn,
  deactivateOtherUsers,
  findResidue,
  neutralizeSecrets,
  rewriteIds,
  staleRegistryEntries,
  textColumns,
  unclassifiedTextColumns,
  type CatalogColumn,
} from "./export.rewrite";

/**
 * Riscrittura degli id e segreti, su database temporanei veri (schema del
 * cloud, righe scritte dal test). Servono `DATABASE_URL_EXPORT` e `PG_BIN_DIR`:
 * se mancano il test FALLISCE, non si salta.
 */
const env = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} mancante: il test della riscrittura non si salta in silenzio`);
  return v;
};

const CUID_B = "cmorgbaaaaaaaaaaaaaaaaaaa"; // azienda esportata
const CUID_Y = "cmusryaaaaaaaaaaaaaaaaaaa"; // esportatore
const CUID_Z = "cmusrzaaaaaaaaaaaaaaaaaaa"; // un altro utente

let exportUrl = "";
const scratches: ScratchDatabase[] = [];
const clients: pg.Client[] = [];

async function newScratch(name: string): Promise<{ s: ScratchDatabase; c: pg.Client }> {
  const s = await createScratchDatabase({ exportUrl, jobId: `rw${name}-${Date.now()}` });
  scratches.push(s);
  const c = new pg.Client({ connectionString: s.url });
  await c.connect();
  clients.push(c);
  return { s, c };
}

async function dropForeignKeys(c: pg.Client) {
  const { rows } = await c.query<{ t: string; n: string }>(
    `SELECT conrelid::regclass::text AS t, conname AS n FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
  );
  for (const r of rows) await c.query(`ALTER TABLE ${r.t} DROP CONSTRAINT ${pg.escapeIdentifier(r.n)}`);
}

type Required = { column_name: string; data_type: string; udt_name: string };

async function sample(c: pg.Client, col: Required, rowId: string): Promise<unknown> {
  switch (col.data_type) {
    case "text":
    case "character varying":
      return `${rowId}-${col.column_name}`;
    case "integer":
    case "bigint":
    case "smallint":
    case "numeric":
    case "double precision":
    case "real":
      return 0;
    case "boolean":
      return false;
    case "timestamp without time zone":
    case "timestamp with time zone":
    case "date":
      return new Date();
    case "jsonb":
    case "json":
      return "{}";
    case "bytea":
      return Buffer.from([0]);
    case "ARRAY":
      return "{}";
    case "USER-DEFINED": {
      const { rows } = await c.query<{ enumlabel: string }>(
        `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY e.enumsortorder LIMIT 1`,
        [col.udt_name],
      );
      return rows[0].enumlabel;
    }
    default:
      throw new Error(`Tipo non gestito: ${col.data_type} (${col.column_name})`);
  }
}

/** Inserisce una riga: i valori dati piu' un campione per ogni colonna obbligatoria senza default. */
async function ins(c: pg.Client, table: string, values: Record<string, unknown>): Promise<void> {
  const { rows: required } = await c.query<Required>(
    `SELECT column_name, data_type, udt_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO' AND column_default IS NULL`,
    [table],
  );
  const all = new Map<string, unknown>(Object.entries(values));
  const rowId = String(values.id ?? table);
  for (const col of required) if (!all.has(col.column_name)) all.set(col.column_name, await sample(c, col, rowId));
  const names = [...all.keys()].map((n) => pg.escapeIdentifier(n)).join(", ");
  const params = [...all.keys()].map((_, i) => `$${i + 1}`).join(", ");
  await c.query(`INSERT INTO ${pg.escapeIdentifier(table)} (${names}) VALUES (${params})`, [...all.values()]);
}

const one = async (c: pg.Client, sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0];
const json = (v: unknown) => JSON.stringify(v);

beforeAll(() => {
  exportUrl = env("DATABASE_URL_EXPORT");
  env("PG_BIN_DIR");
});

afterAll(async () => {
  for (const c of clients) await c.end().catch(() => undefined);
  for (const s of scratches) await s.drop().catch(() => undefined);
}, 120_000);

describe("registro delle colonne di testo", () => {
  it("ogni colonna di testo dello schema e' classificata e il registro non ha voci orfane", async () => {
    const { c } = await newScratch("cat");
    const columns = await textColumns(c);
    expect(columns.length).toBeGreaterThan(300);
    expect(unclassifiedTextColumns(columns)).toEqual([]);
    expect(staleRegistryEntries(columns)).toEqual([]);
  }, 120_000);

  it("una colonna nuova non classificata fa fallire rewriteIds in modo structured", async () => {
    const { c } = await newScratch("nuova");
    await c.query(`ALTER TABLE "Note" ADD COLUMN "zzStrana" text`);
    expect(unclassifiedTextColumns(await textColumns(c))).toEqual(["Note.zzStrana"]);
    await expect(
      rewriteIds(c, {
        oldOrganizationId: "acme",
        newOrganizationId: "default-organization",
        oldOwnerId: "local-owner",
        newOwnerId: "local-owner",
      }),
    ).rejects.toThrow(/Note\.zzStrana/);
  }, 120_000);
});

describe("l'esportatore e l'azienda sono cuid, e local-owner e' occupato", () => {
  const NOTE_TEXT = "la nota dice che local-owner e' l'admin di default-organization";
  let c: pg.Client;
  let report: Awaited<ReturnType<typeof rewriteIds>>;

  beforeAll(async () => {
    ({ c } = await newScratch("coll"));
    await ins(c, "Organization", { id: CUID_B });
    for (const id of ["local-owner", CUID_Y, CUID_Z]) await ins(c, "User", { id, email: `${id.slice(0, 8)}@x.test` });
    for (const [i, u] of ["local-owner", CUID_Y, CUID_Z].entries()) {
      await ins(c, "Membership", { id: `mem${i}`, organizationId: CUID_B, userId: u });
    }
    // Una nota di chi ha local-owner: testo libero con le due parole, HTML con una menzione a lui e a Y.
    await ins(c, "Note", {
      id: "note-x",
      organizationId: CUID_B,
      authorId: "local-owner",
      title: NOTE_TEXT,
      content: `<p>${NOTE_TEXT} <span data-type="mention" data-id="local-owner">@x</span> <span data-type="mention" data-id='${CUID_Y}'>@y</span></p>`,
      allowedViewerIds: ["local-owner", CUID_Z],
    });
    // Una nota di Y che contiene il suo id dentro una frase (modo substring).
    await ins(c, "Note", {
      id: "note-y",
      organizationId: CUID_B,
      authorId: CUID_Y,
      title: `scritta da ${CUID_Y} per ${CUID_B}`,
      content: "x",
    });
    await ins(c, "AuditLog", {
      id: "audit-1",
      organizationId: CUID_B,
      entityId: "note-x",
      after: json({ assignedToId: "local-owner", note: NOTE_TEXT, userIds: ["local-owner"] }),
    });
    await ins(c, "Attachment", { id: "att-1", organizationId: CUID_B, storageKey: `org/${CUID_B}/files/a.pdf` });
    await ins(c, "Task", { id: "task-1", organizationId: CUID_B, description: NOTE_TEXT, title: "t" });
    report = await rewriteIds(c, {
      oldOrganizationId: CUID_B,
      newOrganizationId: "default-organization",
      oldOwnerId: CUID_Y,
      newOwnerId: "local-owner",
    });
  }, 180_000);

  it("sposta chi ha gia' local-owner in former-<cuid> e dà local-owner all'esportatore", async () => {
    const ids = (await c.query<{ id: string }>(`SELECT id FROM "User" ORDER BY id`)).rows.map((r) => r.id);
    expect(ids).toContain("local-owner");
    const former = ids.filter((i) => i.startsWith("former-"));
    expect(former).toHaveLength(1);
    expect(report.formerOwnerId).toBe(former[0]);
    expect(ids).toContain(CUID_Z);
    expect(ids).not.toContain(CUID_Y);
    // Le righe di chi e' stato spostato lo seguono con il nuovo id (FK compresa).
    expect((await one(c, `SELECT "authorId" FROM "Note" WHERE id = 'note-x'`)).authorId).toBe(former[0]);
    expect((await one(c, `SELECT count(*)::int AS n FROM "Membership" WHERE "userId" = $1`, [former[0]])).n).toBe(1);
    // Le righe dell'esportatore hanno local-owner.
    expect((await one(c, `SELECT "authorId" FROM "Note" WHERE id = 'note-y'`)).authorId).toBe("local-owner");
    expect((await one(c, `SELECT count(*)::int AS n FROM "Membership" WHERE "userId" = 'local-owner'`)).n).toBe(1);
  });

  it("il testo libero con local-owner e default-organization resta identico", async () => {
    expect((await one(c, `SELECT title FROM "Note" WHERE id = 'note-x'`)).title).toBe(NOTE_TEXT);
    expect((await one(c, `SELECT description FROM "Task" WHERE id = 'task-1'`)).description).toBe(NOTE_TEXT);
    const after = (await one(c, `SELECT after FROM "AuditLog" WHERE id = 'audit-1'`)).after;
    expect(after.note).toBe(NOTE_TEXT);
    const html = (await one(c, `SELECT content FROM "Note" WHERE id = 'note-x'`)).content as string;
    expect(html).toContain(`<p>${NOTE_TEXT} `); // il testo fuori dal data-id e' intatto
  });

  it("cambiano solo le posizioni note: data-id, array, valori sotto chiavi *Id e prefisso delle chiavi", async () => {
    const former = report.formerOwnerId!;
    const html = (await one(c, `SELECT content FROM "Note" WHERE id = 'note-x'`)).content as string;
    expect(html).toContain(`data-id="${former}"`);
    expect(html).toContain(`data-id='local-owner'`); // era Y (apici singoli): ora e' local-owner
    expect(html).not.toContain(CUID_Y);
    const viewers = (await one(c, `SELECT "allowedViewerIds" AS v FROM "Note" WHERE id = 'note-x'`)).v as string[];
    expect(viewers).toEqual([former, CUID_Z]);
    const after = (await one(c, `SELECT after FROM "AuditLog" WHERE id = 'audit-1'`)).after;
    expect(after.assignedToId).toBe(former);
    expect(after.userIds).toEqual([former]);
    expect((await one(c, `SELECT "organizationId" FROM "Note" WHERE id = 'note-x'`)).organizationId).toBe("default-organization");
    expect((await one(c, `SELECT id FROM "Organization"`)).id).toBe("default-organization");
    expect((await one(c, `SELECT "storageKey" FROM "Attachment"`)).storageKey).toBe("org/default-organization/files/a.pdf");
    expect((await one(c, `SELECT "entityId" FROM "AuditLog"`)).entityId).toBe("note-x");
  });

  it("con un esportatore cuid il suo id dentro una frase viene riscritto (modo substring)", async () => {
    expect((await one(c, `SELECT title FROM "Note" WHERE id = 'note-y'`)).title).toBe(
      "scritta da local-owner per default-organization",
    );
  });

  it("il report elenca le colonne cambiate", () => {
    const names = report.columnsChanged.map((x) => `${x.table}.${x.column}`);
    expect(names).toEqual(expect.arrayContaining(["Note.authorId", "Note.allowedViewerIds", "Note.content", "AuditLog.after"]));
    expect(report.columnsChanged.every((x) => x.rows > 0)).toBe(true);
  });
});

describe("azienda e esportatore non cuid", () => {
  it("un'azienda con id a parola si riscrive solo nelle posizioni note", async () => {
    const { c } = await newScratch("parola");
    const ORG = "acme-org";
    await dropForeignKeys(c);
    await ins(c, "Organization", { id: ORG });
    await ins(c, "User", { id: "local-owner" });
    await ins(c, "Membership", { id: "m1", organizationId: ORG, userId: "local-owner" });
    await ins(c, "Note", {
      id: "n1",
      organizationId: ORG,
      authorId: "local-owner",
      title: "il cliente acme-org e il suo local-owner",
      content: `<p>acme-org</p>`,
    });
    await ins(c, "Attachment", { id: "a1", organizationId: ORG, storageKey: `org/${ORG}/x/acme-org.pdf`, fileName: "acme-org.pdf" });
    await ins(c, "QuoteVersion", {
      id: "qv1",
      organizationId: ORG,
      snapshot: json({ assets: { brandLogoKey: `org/${ORG}/logo.png`, other: "acme-org" }, clientId: ORG }),
      assetManifest: json({ brandLogo: { key: `org/${ORG}/logo.png`, size: 1, copied: true } }),
    });
    const report = await rewriteIds(c, {
      oldOrganizationId: ORG,
      newOrganizationId: "default-organization",
      oldOwnerId: "local-owner",
      newOwnerId: "local-owner",
    });
    expect(report.formerOwnerId).toBeUndefined();
    expect((await one(c, `SELECT "organizationId" FROM "Note"`)).organizationId).toBe("default-organization");
    expect((await one(c, `SELECT id FROM "Organization"`)).id).toBe("default-organization");
    const note = await one(c, `SELECT title, content FROM "Note"`);
    expect(note.title).toBe("il cliente acme-org e il suo local-owner");
    expect(note.content).toBe("<p>acme-org</p>");
    const att = await one(c, `SELECT "storageKey", "fileName" FROM "Attachment"`);
    expect(att.storageKey).toBe("org/default-organization/x/acme-org.pdf");
    expect(att.fileName).toBe("acme-org.pdf");
    const qv = await one(c, `SELECT snapshot, "assetManifest" FROM "QuoteVersion"`);
    expect(qv.snapshot.assets.brandLogoKey).toBe("org/default-organization/logo.png");
    expect(qv.snapshot.assets.other).toBe("acme-org");
    expect(qv.snapshot.clientId).toBe("default-organization");
    expect(qv.assetManifest.brandLogo.key).toBe("org/default-organization/logo.png");
    expect(await findResidue(c, [{ id: ORG, mode: "structured" }])).toEqual([]);
  }, 180_000);

  it("l'esportatore che e' gia' local-owner e l'azienda gia' default non cambiano nulla", async () => {
    const { c } = await newScratch("noop");
    await ins(c, "Organization", { id: "default-organization" });
    await ins(c, "User", { id: "local-owner" });
    await ins(c, "Membership", { id: "m1", organizationId: "default-organization", userId: "local-owner" });
    const report = await rewriteIds(c, {
      oldOrganizationId: "default-organization",
      newOrganizationId: "default-organization",
      oldOwnerId: "local-owner",
      newOwnerId: "local-owner",
    });
    expect(report).toEqual({ columnsChanged: [], formerOwnerId: undefined });
    expect((await one(c, `SELECT count(*)::int AS n FROM "User"`)).n).toBe(1);
  }, 120_000);
});

describe("il residuo dopo la riscrittura", () => {
  /** Una riga per tabella con l'id vecchio in OGNI colonna di testo che lo schema permette. */
  async function populate(c: pg.Client, oldOrg: string, oldOwner: string): Promise<CatalogColumn[]> {
    await dropForeignKeys(c);
    const columns = await textColumns(c);
    const { rows: tables } = await c.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    );
    for (const { tablename } of tables) {
      const values: Record<string, unknown> = {};
      for (const col of columns.filter((x) => x.table === tablename)) {
        const kind = classifyTextColumn(col);
        const name = col.column;
        if (kind === "id" && col.shape === "scalar") {
          values[name] =
            name === "organizationId" || (name === "id" && tablename === "Organization")
              ? oldOrg
              : name === "id" && tablename !== "User"
                ? `row-${tablename}`
                : oldOwner;
        } else if (kind === "id" && col.shape === "array") values[name] = [oldOwner];
        else if (kind === "json") {
          values[name] = json({
            assignedToId: oldOwner,
            organizationId: oldOrg,
            snapshot: { assets: { brandLogoKey: `org/${oldOrg}/a.png` } },
            nested: [{ createdById: oldOwner, ids: [oldOwner] }],
            [`org/${oldOrg}/key.pdf`]: 1,
            frase: `testo con ${oldOwner} e ${oldOrg}`,
          });
        } else if (kind === "html") values[name] = `<p>ciao <span data-type="mention" data-id="${oldOwner}">@x</span> ${oldOrg}</p>`;
        else if (kind === "storageKey") values[name] = `org/${oldOrg}/file.png`;
        else if (kind === "binary") values[name] = Buffer.from(`xx ${oldOwner} yy ${oldOrg}`);
        else if (kind === "free" && col.shape === "scalar") values[name] = `testo con ${oldOwner} e ${oldOrg} dentro`;
        else if (kind === "free" && col.shape === "array") values[name] = [`${oldOwner}`];
      }
      if (tablename === "User") values.id = oldOwner;
      if (tablename === "CollabDoc") values.name = `note:row-x`;
      await ins(c, tablename, values);
    }
    return columns;
  }

  const pairs: { label: string; org: string; owner: string; newOwner: string }[] = [
    { label: "cuid (substring, ovunque)", org: CUID_B, owner: CUID_Y, newOwner: "local-owner" },
    { label: "parole (structured, posizioni note)", org: "acme-org", owner: "legacy-admin", newOwner: "local-owner" },
  ];

  for (const p of pairs) {
    it(`findResidue restituisce [] dopo rewriteIds: ${p.label}`, async () => {
      const { c } = await newScratch(p.label.startsWith("cuid") ? "resc" : "resw");
      await populate(c, p.org, p.owner);
      const mode = p.label.startsWith("cuid") ? "substring" : "structured";
      const needles = [
        { id: p.owner, mode },
        { id: p.org, mode },
      ] as const;

      // Il controllo vede il residuo prima della riscrittura (non e' un controllo vuoto).
      const before = await findResidue(c, [...needles]);
      expect(before.length).toBeGreaterThan(50);

      const report = await rewriteIds(c, {
        oldOrganizationId: p.org,
        newOrganizationId: "default-organization",
        oldOwnerId: p.owner,
        newOwnerId: p.newOwner,
      });
      expect(report.columnsChanged.length).toBeGreaterThan(50);
      expect(await findResidue(c, [...needles])).toEqual([]);

      // Nel modo structured il testo libero non e' cambiato; nel modo substring si'.
      const freeNow = (await one(c, `SELECT title FROM "Note"`)).title as string;
      if (mode === "structured") expect(freeNow).toBe(`testo con ${p.owner} e ${p.org} dentro`);
      else expect(freeNow).toBe(`testo con ${p.newOwner} e default-organization dentro`);
    }, 240_000);
  }
});

describe("segreti e utenti inattivi", () => {
  let c: pg.Client;
  beforeAll(async () => {
    ({ c } = await newScratch("segr"));
    const org = "default-organization";
    await ins(c, "Organization", { id: org });
    for (const id of ["local-owner", "altro"]) await ins(c, "User", { id, email: `${id}@x.test`, passwordHash: "hash-segreto", isActive: true });
    await ins(c, "Membership", { id: "m-owner", organizationId: org, userId: "local-owner", role: "admin" });
    await ins(c, "Membership", {
      id: "m-altro",
      organizationId: org,
      userId: "altro",
      role: "admin",
      taxCode: "TAXCODEM1",
      iban: "IT60X",
      phone: "333",
      country: "IT",
      invoicePrefix: "FT",
      vatNumber: "IT1",
      taxRegime: "forfettario",
      contributoPrevidenzialeRate: 4,
      personalTaxRate: 22,
      companyTaxRate: 24,
      personalMainAccountId: "acc1",
    });
    await ins(c, "UserProfile", { id: "p-owner", userId: "local-owner", signatureStorageKey: "k/mia", discordUserId: "d1" });
    await ins(c, "UserProfile", {
      id: "p-altro",
      userId: "altro",
      signatureStorageKey: "k/firma",
      signatureUrl: "u",
      signatureMimeType: "image/png",
      discordUserId: "d2",
      googleCalendarEmail: "g@x.test",
      displayName: "Altro",
    });
    await ins(c, "ApiToken", { id: "tk1", organizationId: org, userId: "local-owner", tokenHash: "sha-vero" });
    await ins(c, "EmailAccount", { id: "em1", organizationId: org, userId: "local-owner", encryptedPassword: "cifrata", syncEnabled: true });
    await ins(c, "FileShare", { id: "fs1", organizationId: org, publicToken: "tok-pubblico", passwordHash: "bcrypt" });
    await ins(c, "CallProposal", { id: "cp1", organizationId: org, publicToken: "tok-call" });
    await ins(c, "OrganizationSettings", { organizationId: org, discordWebhookUrl: "https://discord.com/api/webhooks/1/secret" });
    await ins(c, "Attachment", { id: "at1", organizationId: org, storageBackend: "s3" });
    const hook = "https://discord.com/api/webhooks/1/secret";
    await ins(c, "AuditLog", {
      id: "aud-set",
      organizationId: org,
      action: "settings.updated",
      entityType: "AppSettings",
      entityId: org,
      before: JSON.stringify({ brandName: "Prima", discordWebhookUrl: hook, nested: { tokenHash: "x", lista: [{ discordWebhookUrl: hook }] } }),
      after: JSON.stringify({ brandName: "Dopo", discordWebhookUrl: hook }),
    });
  }, 180_000);

  it("un audit settings.updated con un webhook nel before e nell'after non porta l'URL", async () => {
    await neutralizeSecrets(c);
    const row = await one(c, `SELECT "before", "after" FROM "AuditLog" WHERE id = 'aud-set'`);
    expect(JSON.stringify(row)).not.toContain("discord.com");
    expect(row.before).toEqual({ brandName: "Prima", nested: { lista: [{}] } });
    expect(row.after).toEqual({ brandName: "Dopo" });
  });

  it("assertSecretsClassified passa sullo schema attuale", async () => {
    await expect(assertSecretsClassified(c)).resolves.toBeUndefined();
  });

  it("neutralizeSecrets azzera ogni segreto e disattiva cio' che ne dipendeva", async () => {
    const done = await neutralizeSecrets(c);
    expect(done.length).toBeGreaterThanOrEqual(6);
    expect((await one(c, `SELECT count(*)::int AS n FROM "User" WHERE "passwordHash" IS NOT NULL`)).n).toBe(0);
    expect((await one(c, `SELECT count(*)::int AS n FROM "ApiToken" WHERE "tokenHash" NOT LIKE 'revoked-%'`)).n).toBe(0);
    expect((await one(c, `SELECT "tokenHash", "revokedAt" FROM "ApiToken"`)).tokenHash).toBe("revoked-tk1");
    expect((await one(c, `SELECT "revokedAt" FROM "ApiToken"`)).revokedAt).not.toBeNull();
    expect((await one(c, `SELECT count(*)::int AS n FROM "EmailAccount" WHERE "encryptedPassword" <> ''`)).n).toBe(0);
    expect((await one(c, `SELECT "syncEnabled" FROM "EmailAccount"`)).syncEnabled).toBe(false);
    const share = await one(c, `SELECT "publicToken", "passwordHash", "revokedAt" FROM "FileShare"`);
    expect(share.publicToken).toBe("revoked-fs1");
    expect(share.passwordHash).toBe("");
    expect(share.revokedAt).not.toBeNull();
    expect((await one(c, `SELECT "publicToken" FROM "CallProposal"`)).publicToken).toBeNull();
    expect((await one(c, `SELECT "discordWebhookUrl" FROM "OrganizationSettings"`)).discordWebhookUrl).toBeNull();
    await expect(assertSecretsClassified(c)).resolves.toBeUndefined();
  });

  it("deactivateOtherUsers e applyArchiveRules: altri inattivi, dati personali azzerati, esportatore owner", async () => {
    expect(await deactivateOtherUsers(c, "local-owner")).toBe(1);
    const result = await applyArchiveRules(c, "local-owner");
    expect(result.personal).toEqual({ membership: 1, profile: 1 });
    const users = (await c.query(`SELECT id, "isActive", "passwordHash" FROM "User" ORDER BY id`)).rows;
    expect(users).toEqual([
      { id: "altro", isActive: false, passwordHash: null },
      { id: "local-owner", isActive: true, passwordHash: null },
    ]);
    const roles = (await c.query(`SELECT "userId", role FROM "Membership" ORDER BY "userId"`)).rows;
    expect(roles).toEqual([
      { userId: "altro", role: "admin" }, // un altro admin non cambia ruolo
      { userId: "local-owner", role: "owner" },
    ]);
    const m = await one(c, `SELECT * FROM "Membership" WHERE "userId" = 'altro'`);
    expect(m.taxCode).toBeNull();
    expect(m.vatNumber).toBeNull();
    expect(m.taxRegime).toBe("ordinario");
    expect(Number(m.contributoPrevidenzialeRate)).toBe(0);
    expect(m.personalTaxRate).toBeNull();
    expect(m.companyTaxRate).toBeNull();
    expect(m.personalMainAccountId).toBeNull();
    for (const k of ["iban", "phone", "email", "country", "bankName", "addressLine1", "logoUrl"]) expect(m[k], k).toBeNull();
    expect(m.invoicePrefix).toBe("FT"); // contatore di lavoro: resta
    const pAltro = await one(c, `SELECT * FROM "UserProfile" WHERE "userId" = 'altro'`);
    for (const k of ["signatureUrl", "signatureStorageKey", "signatureMimeType", "discordUserId", "googleCalendarEmail"]) {
      expect(pAltro[k], k).toBeNull();
    }
    expect(pAltro.displayName).toBe("Altro"); // nome e displayName restano
    // Le colonne dell'esportatore restano.
    const pOwner = await one(c, `SELECT * FROM "UserProfile" WHERE "userId" = 'local-owner'`);
    expect(pOwner.signatureStorageKey).toBe("k/mia");
    expect((await one(c, `SELECT "storageBackend" FROM "Attachment"`)).storageBackend).toBe("local");
  });

  it("una colonna da segreto non classificata fa fallire assertSecretsClassified e la nomina", async () => {
    const { c: other } = await newScratch("finta");
    await other.query(`ALTER TABLE "OrganizationSettings" ADD COLUMN "openrouterKeyEncrypted" text`);
    await expect(assertSecretsClassified(other)).rejects.toThrow(/OrganizationSettings\.openrouterKeyEncrypted/);
  }, 120_000);
});
