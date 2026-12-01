import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { type Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import * as attachmentRepo from "./attachment.repository";
import type { ListFilesQuery } from "./attachment.types";

/**
 * Integration test del repository allegati su PostgreSQL reale: solo ciò che gli
 * unit test (Prisma mockato) non possono provare — la composizione `AND` di
 * visibilità e filtri in `listAll`, l'ordinamento/paginazione SQL, le
 * aggregazioni di `sumSizes` (soft delete esclusi, QuotePdf compresi) e i
 * `groupBy` dei conteggi per cartella/cliente.
 *
 * `Attachment` non ha vincoli FK (entityId/clientId/folderId/uploadedById sono
 * colonne libere, v. schema.prisma): gli id usati qui sono stringhe sintetiche.
 * Servono righe vere solo per QuotePdf (FK verso Quote → Client). Il cleanup
 * cancella per id solo ciò che il test ha creato, mai con deleteMany({}).
 */

let attachmentIds: string[] = [];
let quoteIds: string[] = [];
let clientIds: string[] = [];

afterEach(async () => {
  await prisma.attachment.deleteMany({ where: { id: { in: attachmentIds } } });
  // I QuotePdf seguono il preventivo (onDelete: Cascade).
  await prisma.quote.deleteMany({ where: { id: { in: quoteIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  attachmentIds = [];
  quoteIds = [];
  clientIds = [];
});

function unique(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function createAttachment(
  data: Partial<Prisma.AttachmentUncheckedCreateInput> = {},
) {
  const row = await prisma.attachment.create({
    data: {
      fileName: "documento.pdf",
      storageBackend: "s3",
      storageKey: `files/${unique()}.pdf`,
      fileSize: 1_000,
      mimeType: "application/pdf",
      ...data,
    },
  });
  attachmentIds.push(row.id);
  return row;
}

async function createQuotePdf(fileSize: number) {
  const client = await prisma.client.create({ data: { name: `ZInteg ${unique()}` } });
  clientIds.push(client.id);
  const quote = await prisma.quote.create({
    data: {
      clientId: client.id,
      issuedByUserId: "test-user",
      number: `ZI-${unique()}`,
      issuerTaxRegime: "ordinario",
    },
  });
  quoteIds.push(quote.id);
  return prisma.quotePdf.create({
    data: {
      quoteId: quote.id,
      version: 1,
      fileName: "preventivo.pdf",
      storageBackend: "s3",
      storageKey: `quotes/${unique()}.pdf`,
      fileSize,
    },
  });
}

/** Query di lista con i default dello schema, sovrascrivibili nel singolo test. */
function query(over: Partial<ListFilesQuery> = {}): ListFilesQuery {
  return { page: 1, pageSize: 20, sort: "createdAt", dir: "desc", ...over };
}

/** Visibilità "tutto", per i test che non stanno provando i filtri di sicurezza. */
const TUTTO: Prisma.AttachmentWhereInput = {};

describe("listAll — visibilità e filtri", () => {
  it("la clausola di sicurezza resta in AND: un filtro utente non allarga l'ambito", async () => {
    const clientId = `ZInteg-${unique()}`;
    await createAttachment({ entityType: "client", entityId: "c1", clientId });
    const preventivo = await createAttachment({
      entityType: "quote",
      entityId: "q1",
      clientId,
    });

    // Attore che può vedere solo i file dei clienti: chiedere esplicitamente i
    // preventivi non deve farli comparire.
    const visibilita: Prisma.AttachmentWhereInput = {
      OR: [{ entityType: { in: ["client"] } }],
    };
    const soloClienti = await attachmentRepo.listAll(visibilita, query({ clientId }));
    expect(soloClienti.total).toBe(1);
    expect(soloClienti.items.map((i) => i.id)).not.toContain(preventivo.id);

    const forzato = await attachmentRepo.listAll(
      visibilita,
      query({ clientId, entityType: "quote" }),
    );
    expect(forzato.items).toHaveLength(0);
  });

  it("ricerca su fileName insensitive, gruppo MIME e uploadedById", async () => {
    const clientId = `ZInteg-${unique()}`;
    await createAttachment({ clientId, fileName: "Contratto FINALE.pdf", uploadedById: "u1" });
    await createAttachment({
      clientId,
      fileName: "logo contratto.png",
      mimeType: "image/png",
      uploadedById: "u2",
    });
    await createAttachment({ clientId, fileName: "altro.pdf", uploadedById: "u1" });

    const perNome = await attachmentRepo.listAll(TUTTO, query({ clientId, q: "contratto" }));
    expect(perNome.total).toBe(2);

    const immagini = await attachmentRepo.listAll(
      TUTTO,
      query({ clientId, mimeGroup: "images" }),
    );
    expect(immagini.items.map((i) => i.fileName)).toEqual(["logo contratto.png"]);

    const perUtente = await attachmentRepo.listAll(
      TUTTO,
      query({ clientId, uploadedById: "u1" }),
    );
    expect(perUtente.total).toBe(2);
  });

  it.each([
    ["fileSize", "asc", ["piccolo.pdf", "medio.pdf", "grande.pdf"]],
    ["fileSize", "desc", ["grande.pdf", "medio.pdf", "piccolo.pdf"]],
    ["fileName", "asc", ["grande.pdf", "medio.pdf", "piccolo.pdf"]],
  ] as const)("ordina per %s %s", async (sort, dir, atteso) => {
    const clientId = `ZInteg-${unique()}`;
    await createAttachment({ clientId, fileName: "medio.pdf", fileSize: 2_000 });
    await createAttachment({ clientId, fileName: "grande.pdf", fileSize: 3_000 });
    await createAttachment({ clientId, fileName: "piccolo.pdf", fileSize: 1_000 });

    const result = await attachmentRepo.listAll(TUTTO, query({ clientId, sort, dir }));
    expect(result.items.map((i) => i.fileName)).toEqual(atteso);
  });

  it("pagina mantenendo il totale complessivo", async () => {
    const clientId = `ZInteg-${unique()}`;
    for (const size of [1_000, 2_000, 3_000]) {
      await createAttachment({ clientId, fileSize: size });
    }
    const page2 = await attachmentRepo.listAll(
      TUTTO,
      query({ clientId, sort: "fileSize", dir: "asc", page: 2, pageSize: 2 }),
    );
    expect(page2.total).toBe(3);
    expect(page2.items.map((i) => i.fileSize)).toEqual([3_000]);
    expect(page2).toMatchObject({ page: 2, pageSize: 2 });
  });

  it("folderId 'root' prende solo i diretti in radice, non i file di un'entità", async () => {
    const folderId = `ZInteg-${unique()}`;
    const radice = await createAttachment({ fileName: `radice-${folderId}.pdf` });
    const inCartella = await createAttachment({ folderId, fileName: `cartella-${folderId}.pdf` });
    // File di un'entità: folderId non è significativo, non deve uscire in radice.
    await createAttachment({
      entityType: "client",
      entityId: "c1",
      fileName: `entita-${folderId}.pdf`,
    });

    const inRadice = await attachmentRepo.listAll(
      TUTTO,
      query({ folderId: "root", q: folderId }),
    );
    expect(inRadice.items.map((i) => i.id)).toEqual([radice.id]);

    const dentro = await attachmentRepo.listAll(TUTTO, query({ folderId }));
    expect(dentro.items.map((i) => i.id)).toEqual([inCartella.id]);
  });

  it("esclude i file cancellati", async () => {
    const clientId = `ZInteg-${unique()}`;
    await createAttachment({ clientId });
    await createAttachment({ clientId, deletedAt: new Date() });
    const result = await attachmentRepo.listAll(TUTTO, query({ clientId }));
    expect(result.total).toBe(1);
  });
});

describe("sumSizes", () => {
  /** Byte di una categoria nel risultato (0 se assente). */
  function bytesOf(
    sizes: Awaited<ReturnType<typeof attachmentRepo.sumSizes>>,
    entityType: string | null,
  ): number {
    return sizes.byEntityType.find((r) => r.entityType === entityType)?.bytes ?? 0;
  }

  it("somma per categoria i file attivi e i PDF dei preventivi, saltando i cancellati", async () => {
    // Confronto a delta: la tabella è condivisa, contano gli scostamenti.
    const prima = await attachmentRepo.sumSizes();

    const clientId = `ZInteg-${unique()}`;
    await createAttachment({ entityType: "client", entityId: "c1", clientId, fileSize: 5_000 });
    await createAttachment({ fileSize: 3_000 }); // caricamento diretto
    await createAttachment({ clientId, fileSize: 9_999, deletedAt: new Date() });
    await createQuotePdf(7_000);

    const dopo = await attachmentRepo.sumSizes();
    expect(dopo.total.bytes - prima.total.bytes).toBe(8_000);
    expect(dopo.total.count - prima.total.count).toBe(2);
    expect(bytesOf(dopo, "client") - bytesOf(prima, "client")).toBe(5_000);
    // I caricamenti diretti sono la categoria con entityType null.
    expect(bytesOf(dopo, null) - bytesOf(prima, null)).toBe(3_000);
    expect(dopo.quotePdf.bytes - prima.quotePdf.bytes).toBe(7_000);
    expect(dopo.quotePdf.count - prima.quotePdf.count).toBe(1);
  });

  it("i primi clienti per spazio sono ordinati per byte decrescenti", async () => {
    const grande = `ZInteg-grande-${unique()}`;
    const piccolo = `ZInteg-piccolo-${unique()}`;
    await createAttachment({ clientId: grande, fileSize: 800_000 });
    await createAttachment({ clientId: grande, fileSize: 700_000 });
    await createAttachment({ clientId: piccolo, fileSize: 100_000 });

    const sizes = await attachmentRepo.sumSizes();
    const miei = sizes.byClient.filter((r) => [grande, piccolo].includes(r.clientId));
    expect(miei).toEqual([
      { clientId: grande, bytes: 1_500_000, count: 2 },
      { clientId: piccolo, bytes: 100_000, count: 1 },
    ]);
  });
});

describe("sumTotalBytes", () => {
  it("somma file attivi e PDF dei preventivi, saltando i cancellati", async () => {
    const prima = await attachmentRepo.sumTotalBytes();
    await createAttachment({ fileSize: 3_000 });
    await createAttachment({ fileSize: 9_999, deletedAt: new Date() });
    await createQuotePdf(7_000);
    expect((await attachmentRepo.sumTotalBytes()) - prima).toBe(10_000);
  });
});

describe("countByFolder / countByClient", () => {
  it("conta i diretti per cartella, con la radice sotto la chiave vuota", async () => {
    const folderId = `ZInteg-${unique()}`;
    const visibilita: Prisma.AttachmentWhereInput = {
      OR: [{ folderId }, { folderId: null, storageKey: { contains: folderId } }],
    };
    await createAttachment({ folderId });
    await createAttachment({ folderId });
    await createAttachment({ storageKey: `files/${folderId}-radice.pdf` });
    // File di un'entità: mai nei conteggi dell'albero cartelle.
    await createAttachment({
      entityType: "client",
      entityId: "c1",
      storageKey: `files/${folderId}-entita.pdf`,
    });
    await createAttachment({ folderId, deletedAt: new Date() });

    expect(await attachmentRepo.countByFolder(visibilita)).toEqual({
      [folderId]: 2,
      "": 1,
    });
  });

  it("conta per cliente i file visibili, esclusi quelli senza cliente", async () => {
    const clientId = `ZInteg-${unique()}`;
    await createAttachment({ clientId, entityType: "client", entityId: "c1" });
    await createAttachment({ clientId, entityType: "project", entityId: "p1" });
    await createAttachment({ storageKey: `files/${clientId}-senza-cliente.pdf` });

    const counts = await attachmentRepo.countByClient({ clientId });
    expect(counts).toEqual({ [clientId]: 2 });
  });
});
