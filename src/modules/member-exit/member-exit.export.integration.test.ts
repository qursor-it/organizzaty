import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import yauzl from "yauzl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import { withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { buildMemberExport, memberExportAttachmentBytes } from "./member-exit.export";

/**
 * Archivio dei dati personali, parte finanza (task 12a): due utenti, due aziende, righe incrociate.
 * Il database e' quello vero; le aziende le crea il test.
 */
const tag = randomUUID().slice(0, 8);
let orgA = "";
let orgB = "";
const uA = `u-zexp-a-${tag}`;
const uB = `u-zexp-b-${tag}`;
const uEmpty = `u-zexp-c-${tag}`;
const actor = (id: string): AuthUser => ({ id, role: Role.member, isActive: true, moduleAccess: {} }) as AuthUser;

async function unzip(stream: NodeJS.ReadableStream): Promise<Map<string, Buffer>> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c as Buffer));
  const zip = await new Promise<yauzl.ZipFile>((res, rej) =>
    yauzl.fromBuffer(Buffer.concat(chunks), { lazyEntries: true }, (e, z) => (e ? rej(e) : res(z))),
  );
  const out = new Map<string, Buffer>();
  await new Promise<void>((res, rej) => {
    zip.on("end", res);
    zip.on("error", rej);
    zip.on("entry", (entry: yauzl.Entry) => {
      zip.openReadStream(entry, (e, s) => {
        if (e) return rej(e);
        const parts: Buffer[] = [];
        s.on("data", (d: Buffer) => parts.push(d));
        s.on("end", () => {
          out.set(entry.fileName, Buffer.concat(parts));
          zip.readEntry();
        });
      });
    });
    zip.readEntry();
  });
  return out;
}

async function seed(user: string, label: string) {
  const personal = await prisma.moneyAccount.create({ data: { name: `Personale ${label}`, ownerUserId: user, initialBalance: 100 } });
  const company = await prisma.moneyAccount.create({ data: { name: `Aziendale ${label}` } });
  const client = await prisma.personalClient.create({ data: { userId: user, name: `Cliente ${label}` } });
  const invoice = await prisma.personalInvoice.create({
    data: {
      userId: user,
      personalClientId: client.id,
      number: `F-${label}`,
      issueDate: new Date("2026-02-01"),
      description: `Lavoro ${label}`,
      amount: 1000,
      status: "paid",
      paidAt: new Date("2026-02-10"),
      toAccountId: personal.id,
    },
  });
  await prisma.personalTaxPayment.create({ data: { userId: user, amount: 100, paidAt: new Date("2026-03-01"), note: `F24 ${label}` } });
  // Movimento che resta all'azienda: lato personale = suo conto, altro lato = conto aziendale.
  await prisma.moneyMovement.create({
    data: { fromAccountId: company.id, toAccountId: personal.id, amount: 50, reason: `Prelievo ${label}`, movementDate: new Date("2026-04-01") },
  });
  await prisma.moneyMovement.create({
    data: { toAccountId: personal.id, personalInvoiceId: invoice.id, amount: 1000, reason: `Incasso ${label}`, movementDate: new Date("2026-02-10") },
  });
}

beforeAll(async () => {
  orgA = (await createTestOrganization({ data: { name: `ZIntegTest Esporta A ${tag}` } })).id;
  orgB = (await createTestOrganization({ data: { name: `ZIntegTest Esporta B ${tag}` } })).id;
  for (const id of [uA, uB, uEmpty]) {
    await platformDb.user.create({
      data: { id, name: id, email: `${id}@test.local`, memberships: { create: { organizationId: orgA, role: Role.member } } },
    });
  }
  await platformDb.membership.update({
    where: { organizationId_userId: { organizationId: orgA, userId: uA } },
    data: { vatNumber: "IT123", personalTaxRate: 20 },
  });
  await platformDb.membership.createMany({
    data: [
      { organizationId: orgB, userId: uA, role: Role.member },
      { organizationId: orgB, userId: uB, role: Role.member },
    ],
  });
  await withOrganization(orgA, async () => {
    await seed(uA, "A1");
    await seed(uB, "B1");
  });
  // Righe incrociate: lo stesso utente e l'altro utente in un'altra azienda.
  await withOrganization(orgB, async () => {
    await seed(uA, "A2");
    await seed(uB, "B2");
  });
});

afterAll(async () => {
  const orgs = [orgA, orgB];
  const where = { where: { organizationId: { in: orgs } } };
  await platformDb.moneyMovement.deleteMany(where);
  await platformDb.personalTaxPayment.deleteMany(where);
  await platformDb.personalInvoice.deleteMany(where);
  await platformDb.personalClient.deleteMany(where);
  await platformDb.moneyAccount.deleteMany(where);
  await platformDb.membership.deleteMany(where);
  await platformDb.user.deleteMany({ where: { id: { in: [uA, uB, uEmpty] } } });
  await deleteTestOrganizations({ where: { id: { in: orgs } } });
  await disconnectDb();
});

describe("buildMemberExport: note, email e task privati (12b)", () => {
  const uN = `u-zexp-n-${tag}`;
  const uM = `u-zexp-m-${tag}`;
  let root = "";
  let storage: LocalFileStorageProvider;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "zexp-"));
    storage = new LocalFileStorageProvider(root);
    for (const id of [uN, uM]) {
      await platformDb.user.create({
        data: { id, name: id, email: `${id}@test.local`, memberships: { create: { organizationId: orgA, role: Role.member } } },
      });
    }
    await withOrganization(orgA, async () => {
      const folder = await prisma.noteFolder.create({ data: { name: "CartellaN", createdById: uN } });
      await prisma.note.create({ data: { authorId: uN, title: "NotaMia", content: "testo <b>mio</b>", folderId: folder.id } });
      await prisma.note.create({ data: { authorId: uM, title: "NotaDiM", content: "x" } });
      await prisma.note.create({ data: { authorId: uM, title: "NotaCondivisaDaM", content: "x", allowedViewerIds: [uN] } });
      await prisma.note.create({ data: { authorId: uN, title: "NotaPubblica", content: "x", isPublic: true } });
      const client = await prisma.client.create({ data: { name: "ClienteZ" } });
      const enc = { encryptedPassword: "x" };
      await prisma.emailAccount.create({ data: { userId: uN, label: "n", emailAddress: "n@zexp.test", ...enc } });
      await prisma.emailAccount.create({ data: { userId: uN, label: "old", emailAddress: "vecchia@zexp.test", deletedAt: new Date(), ...enc } });
      await prisma.emailAccount.create({ data: { userId: uM, label: "m", emailAddress: "m@zexp.test", ...enc } });
      const mail = (subject: string, from: string, extra: Record<string, unknown> = {}) =>
        prisma.communication.create({
          data: { kind: "email", subject, body: `corpo ${subject}`, occurredAt: new Date("2026-05-01"), fromAddress: from, toAddresses: "altro@esterno.test", ...extra },
        });
      const mine = await mail("MailMia", "n@zexp.test");
      await mail("MailCliente", "n@zexp.test", { clientId: client.id });
      await mail("MailVecchiaCasella", "vecchia@zexp.test");
      await mail("MailDiM", "m@zexp.test");
      for (const [name, size] of [["a.txt", 60], ["b.txt", 60]] as const) {
        const key = `org/${orgA}/zexp-${tag}/${name}`;
        await storage.put(key, Buffer.alloc(size, "x"));
        await prisma.attachment.create({
          data: { entityType: "communication", entityId: mine.id, fileName: name, storageBackend: "local", storageKey: key, fileSize: size, mimeType: "text/plain" },
        });
      }
      await prisma.task.create({ data: { title: "TaskPrivatoN", code: `ZX-${tag}-1`, ownerId: uN } });
      await prisma.task.create({ data: { title: "TaskPrivatoM", code: `ZX-${tag}-2`, ownerId: uM } });
      await prisma.task.create({ data: { title: "TaskPubblico", code: `ZX-${tag}-3` } });
    });
  });

  afterAll(async () => {
    const where = { where: { organizationId: orgA } };
    await platformDb.attachment.deleteMany(where);
    await platformDb.communication.deleteMany(where);
    await platformDb.emailAccount.deleteMany(where);
    await platformDb.note.deleteMany(where);
    await platformDb.noteFolder.deleteMany(where);
    await platformDb.task.deleteMany(where);
    await platformDb.client.deleteMany(where);
    await platformDb.membership.deleteMany({ where: { userId: { in: [uN, uM] } } });
    await platformDb.user.deleteMany({ where: { id: { in: [uN, uM] } } });
    await rm(root, { recursive: true, force: true });
  });

  const text = (files: Map<string, Buffer>) => [...files.values()].map((b) => b.toString("utf8")).join("\n");

  it("note, email e task: solo quelli suoi, anche della casella scollegata", async () => {
    const { stream, counts } = await withOrganization(orgA, () => buildMemberExport(actor(uN), { storage, attachmentCapBytes: 100 }));
    const files = await unzip(stream);
    const keys = [...files.keys()];
    expect(keys).toContain("note-private/CartellaN/NotaMia.html");
    expect(files.get("note-private/CartellaN/NotaMia.html")!.toString("utf8")).toContain("<b>mio</b>");
    expect(keys.filter((k) => k.startsWith("note-private/"))).toHaveLength(1);
    const all = text(files);
    for (const no of ["NotaDiM", "NotaCondivisaDaM", "NotaPubblica", "MailCliente", "MailDiM", "TaskPrivatoM", "TaskPubblico"]) {
      expect(all, no).not.toContain(no);
    }
    for (const si of ["MailMia", "MailVecchiaCasella", "TaskPrivatoN"]) expect(all, si).toContain(si);
    expect(counts).toMatchObject({ note: 1, email: 2, task: 1, allegati: 1 });
  });

  it("allegati oltre il tetto: solo elencati nel LEGGIMI", async () => {
    const { stream } = await withOrganization(orgA, () => buildMemberExport(actor(uN), { storage, attachmentCapBytes: 100 }));
    const files = await unzip(stream);
    const att = [...files.keys()].filter((k) => k.startsWith("email-personali/allegati/"));
    expect(att).toHaveLength(1);
    expect(files.get(att[0]!)!.length).toBe(60);
    const readme = files.get("LEGGIMI.txt")!.toString("utf8");
    expect(readme).toContain("b.txt");
    expect(readme).toContain("100 MB");
  });

  it("l'altro utente non vede le email di N", async () => {
    const { stream } = await withOrganization(orgA, () => buildMemberExport(actor(uM), { storage }));
    const all = text(await unzip(stream));
    expect(all).toContain("MailDiM");
    expect(all).toContain("TaskPrivatoM");
    for (const no of ["MailMia", "MailVecchiaCasella", "TaskPrivatoN", "NotaMia"]) expect(all, no).not.toContain(no);
  });
});

describe("buildMemberExport: ogni voce che esce ha la sua parte (giro 1a)", () => {
  const uK = `u-zexp-k-${tag}`;
  let root = "";
  let storage: LocalFileStorageProvider;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "zexp-k-"));
    storage = new LocalFileStorageProvider(root);
    await platformDb.user.create({
      data: { id: uK, name: uK, email: `${uK}@test.local`, memberships: { create: { organizationId: orgA, role: Role.member } } },
    });
    await withOrganization(orgA, async () => {
      const folder = await prisma.fileFolder.create({ data: { name: "PrivataK", createdById: uK, isPublic: false } });
      const note = await prisma.note.create({ data: { authorId: uK, title: "NotaK", content: "k" } });
      const task = await prisma.task.create({ data: { title: "TaskK", code: `ZK-${tag}`, ownerId: uK } });
      await prisma.comment.create({ data: { entityType: "task", entityId: task.id, body: "CommentoK" } });
      const put = async (name: string, data: Record<string, unknown>) => {
        const key = `org/${orgA}/zexp-k-${tag}/${name}`;
        await storage.put(key, Buffer.alloc(10, "k"));
        await prisma.attachment.create({
          data: { fileName: name, storageBackend: "local", storageKey: key, fileSize: 10, mimeType: "text/plain", ...data },
        });
      };
      const dots = await prisma.noteFolder.create({ data: { name: "..", createdById: uK } });
      await prisma.note.create({ data: { authorId: uK, title: "..", content: "k", folderId: dots.id } });
      await put("nelcartella.txt", { folderId: folder.id });
      await put("nota.txt", { entityType: "note", entityId: note.id });
      await put("task.txt", { entityType: "task", entityId: task.id });
    });
  });

  afterAll(async () => {
    const where = { where: { organizationId: orgA } };
    await platformDb.attachment.deleteMany(where);
    await platformDb.comment.deleteMany(where);
    await platformDb.note.deleteMany(where);
    await platformDb.noteFolder.deleteMany(where);
    await platformDb.fileFolder.deleteMany(where);
    await platformDb.task.deleteMany(where);
    await platformDb.membership.deleteMany({ where: { userId: uK } });
    await platformDb.user.deleteMany({ where: { id: uK } });
    await rm(root, { recursive: true, force: true });
  });

  it("file delle cartelle private, allegati di note e task, commenti del task", async () => {
    const { stream } = await withOrganization(orgA, () => buildMemberExport(actor(uK), { storage }));
    const files = await unzip(stream);
    const keys = [...files.keys()];
    expect(keys).toContain("file-privati/PrivataK/nelcartella.txt");
    expect(keys.some((k) => k.startsWith("note-private/_/"))).toBe(true);
    expect(keys).toContain("note-private/allegati/NotaK/nota.txt");
    expect(keys).toContain("task-privati-allegati/ZK-" + tag + "/task.txt");
    expect(files.get("dati-collegati/Task-Comment.csv")!.toString("utf8")).toContain("CommentoK");
  });

  it("memberExportAttachmentBytes somma gli allegati che entrerebbero", async () => {
    expect(await withOrganization(orgA, () => memberExportAttachmentBytes(actor(uK)))).toBe(30);
    expect(await withOrganization(orgA, () => memberExportAttachmentBytes(actor(uEmpty)))).toBe(0);
  });
});

describe("buildMemberExport", () => {
  it("contiene i dati dell'utente in quell'azienda e nient'altro", async () => {
    const { stream, counts, fileName } = await withOrganization(orgA, () => buildMemberExport(actor(uA)));
    expect(fileName).toMatch(/\.zip$/);
    const files = await unzip(stream);
    expect([...files.keys()].sort()).toEqual(
      [
        "LEGGIMI.txt",
        "finanza-personale/clienti.csv",
        "finanza-personale/conti.csv",
        "finanza-personale/fatture.csv",
        "finanza-personale/movimenti.csv",
        "finanza-personale/riepilogo-accantonamento.csv",
        "finanza-personale/versamenti-tasse.csv",
        "profilo-fiscale.csv",
      ].sort(),
    );
    expect(counts).toMatchObject({ clienti: 1, fatture: 1, versamenti: 1, conti: 1, movimenti: 2, riepilogo: 1, profilo: 1 });
    const all = [...files.values()].map((b) => b.toString("utf8")).join("\n");
    expect(all).toContain("A1");
    for (const other of ["B1", "A2", "B2"]) expect(all).not.toContain(other);
    expect(all).not.toContain("Aziendale A1");
    const movimenti = files.get("finanza-personale/movimenti.csv")!.toString("utf8");
    expect(movimenti).toContain("Prelievo A1");
    expect(movimenti).toContain("Conto dell'azienda");
    expect(movimenti).toContain("Entrata");
    expect(files.get("finanza-personale/riepilogo-accantonamento.csv")!.toString("utf8")).toContain("2026;1000;200;100;100");
  });

  it("i CSV sono UTF-8 con BOM e separatore punto e virgola", async () => {
    const { stream } = await withOrganization(orgA, () => buildMemberExport(actor(uA)));
    const files = await unzip(stream);
    for (const [name, body] of files) {
      if (!name.endsWith(".csv")) continue;
      expect(body.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
      expect(body.toString("utf8").split("\r\n")[0]).toContain(";");
    }
  });

  it("l'altro utente della stessa azienda vede solo i suoi", async () => {
    const { stream } = await withOrganization(orgA, () => buildMemberExport(actor(uB)));
    const all = [...(await unzip(stream)).values()].map((b) => b.toString("utf8")).join("\n");
    expect(all).toContain("B1");
    for (const other of ["A1", "A2", "B2"]) expect(all).not.toContain(other);
  });

  it("senza dati personali l'archivio ha solo il LEGGIMI", async () => {
    const { stream, counts } = await withOrganization(orgA, () => buildMemberExport(actor(uEmpty)));
    expect(counts).toEqual({});
    expect([...(await unzip(stream)).keys()]).toEqual(["LEGGIMI.txt"]);
  });
});
