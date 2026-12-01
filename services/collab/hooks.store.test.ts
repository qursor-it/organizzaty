import * as Y from "yjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * storeDocument non deve mai spegnere il sidecar. Caso reale che lo motiva:
 * app aggiornata con nodi nuovi nello schema (es. toggle) e sidecar ancora
 * vecchio → ydocToHtml lancia "Unknown node type" → prima di questa guardia
 * l'errore diventava un unhandledRejection e il processo usciva.
 */

const prismaMock = vi.hoisted(() => ({
  collabDoc: { upsert: vi.fn() },
  transaction: vi.fn(),
  note: { findUnique: vi.fn() },
  notification: { findMany: vi.fn(), createMany: vi.fn() },
  membership: { findMany: vi.fn() },
}));
vi.mock("./prisma", () => ({
  prisma: prismaMock,
  platformDb: {},
  transaction: prismaMock.transaction,
}));

const renderMock = vi.hoisted(() => ({ ydocToHtml: vi.fn() }));
vi.mock("@/lib/collab/render", () => renderMock);

const { storeDocument } = await import("./hooks");
const { seedSheetDoc } = await import("@/lib/collab/sheet");

function payload(noteId = "cmudtvqtf0000p4twinbaqyz5", organizationId = "org-b") {
  const document = new Y.Doc();
  return {
    // id nel formato cuid: parseDocName scarta gli id fuori formato.
    documentName: `note:${noteId}`,
    state: Buffer.from(Y.encodeStateAsUpdate(document)),
    document,
    context: { user: { id: "u1" }, organizationId },
  } as unknown as Parameters<typeof storeDocument>[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("storeDocument", () => {
  it("proiezione fallita: salva solo lo stato Yjs, contentHash invariato, niente colonna", async () => {
    renderMock.ydocToHtml.mockImplementation(() => {
      throw new RangeError("Unknown node type: detailsSummary");
    });

    await expect(storeDocument(payload())).resolves.toBeUndefined();

    expect(prismaMock.collabDoc.upsert).toHaveBeenCalledTimes(1);
    const { update, create } = prismaMock.collabDoc.upsert.mock.calls[0][0];
    expect(update).not.toHaveProperty("contentHash");
    expect(create.contentHash).toBeNull();
    expect(create.organizationId).toBe("org-b");
    expect(prismaMock.transaction).not.toHaveBeenCalled();
  });

  it("un errore del DB durante lo store viene loggato, non rilanciato", async () => {
    renderMock.ydocToHtml.mockReturnValue("<p>ok</p>");
    prismaMock.note.findUnique.mockResolvedValue({ content: "<p>prima</p>", title: "Nota" });
    prismaMock.transaction.mockRejectedValue(new Error("connection reset"));

    await expect(storeDocument(payload())).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });

  describe("azienda della connessione", () => {
    const tx = {
      collabDoc: { upsert: vi.fn() },
      $executeRaw: vi.fn(),
      auditLog: { create: vi.fn() },
    };

    beforeEach(() => {
      prismaMock.transaction.mockImplementation(async (fn: (t: typeof tx) => Promise<void>) => fn(tx));
      prismaMock.notification.findMany.mockResolvedValue([]);
      prismaMock.notification.createMany.mockResolvedValue({ count: 1 });
      prismaMock.membership.findMany.mockResolvedValue([]);
    });

    it("l'audit collab.edit porta l'azienda del contesto", async () => {
      renderMock.ydocToHtml.mockReturnValue("<p>ok</p>");
      prismaMock.note.findUnique.mockResolvedValue({ content: "<p>prima</p>", title: "Nota" });

      await storeDocument(payload("cmudtvqtf0000p4twinbaqaud1", "org-b"));

      expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({
        organizationId: "org-b",
        userId: "u1",
        action: "collab.edit",
      });
    });

    it("la UPDATE grezza della colonna origine filtra anche per azienda", async () => {
      renderMock.ydocToHtml.mockReturnValue("<p>ok</p>");
      prismaMock.note.findUnique.mockResolvedValue({ content: "<p>prima</p>", title: "Nota" });

      await storeDocument(payload("cmudtvqtf0000p4twinbaqupd1", "org-b"));

      const [strings, ...values] = tx.$executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      expect(strings.join("?")).toContain('"organizationId" =');
      expect(values).toContain("org-b");
    });

    it("senza azienda nel contesto non si scrive niente", async () => {
      renderMock.ydocToHtml.mockReturnValue("<p>ok</p>");
      const senza = payload("cmudtvqtf0000p4twinbaqnoo1");
      (senza as unknown as { context: object }).context = { user: { id: "u1" } };

      await storeDocument(senza);

      expect(prismaMock.transaction).not.toHaveBeenCalled();
      expect(tx.collabDoc.upsert).not.toHaveBeenCalled();
    });

    it("foglio: la colonna riceve il JSON del foglio e l'audit conta le celle compilate", async () => {
      const document = new Y.Doc();
      seedSheetDoc(document, {
        v: 1,
        rows: ["r1", "r2"],
        cols: ["a"],
        cells: { "r1:a": { input: "10" }, "r2:a": { input: "={r1!a}*2" } },
        colWidths: {},
      });
      prismaMock.note.findUnique.mockResolvedValue({ content: '{"rows":["r1"],"cols":["a"],"cells":{}}' });

      await storeDocument({
        documentName: "sheet:cmudtvqtf0000p4twinbaqsht1",
        state: Buffer.from(Y.encodeStateAsUpdate(document)),
        document,
        context: { user: { id: "u1" }, organizationId: "org-b" },
      } as unknown as Parameters<typeof storeDocument>[0]);

      const [, ...values] = tx.$executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      const projected = values.find((v) => typeof v === "string" && v.startsWith("{")) as string;
      expect(JSON.parse(projected)).toEqual({
        v: 1,
        rows: ["r1", "r2"],
        cols: ["a"],
        cells: { "r1:a": { input: "10" }, "r2:a": { input: "={r1!a}*2" } },
        colWidths: {},
      });
      expect(renderMock.ydocToHtml).not.toHaveBeenCalled();
      expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({
        before: { content: "0 celle compilate" },
        after: { content: "2 celle compilate" },
      });
    });

    it("foglio oltre 1 MB (pieno, con formule e formattazione): salvato, non scartato", async () => {
      const document = new Y.Doc();
      const rows = Array.from({ length: 500 }, (_, i) => `r${i}`);
      const cols = Array.from({ length: 26 }, (_, i) => `c${i}`);
      const cells: Record<string, { input: string; style: { bold: true; format: "eur" } }> = {};
      for (const r of rows) for (const c of cols) cells[`${r}:${c}`] = { input: `={${r}!${c}}+{$r0!$c0}*1,1`, style: { bold: true, format: "eur" } };
      seedSheetDoc(document, { v: 1, rows, cols, cells, colWidths: {} });
      const state = Buffer.from(Y.encodeStateAsUpdate(document));
      expect(state.byteLength).toBeGreaterThan(1_048_576);
      prismaMock.note.findUnique.mockResolvedValue({ content: "" });

      await storeDocument({
        documentName: "sheet:cmudtvqtf0000p4twinbaqsht2",
        state,
        document,
        context: { user: { id: "u1" }, organizationId: "org-b" },
      } as unknown as Parameters<typeof storeDocument>[0]);

      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it("la mention di un membro porta l'azienda del documento", async () => {
      renderMock.ydocToHtml.mockReturnValue(
        '<p>ciao <span data-type="mention" data-id="u2">@Mario</span></p>',
      );
      prismaMock.note.findUnique.mockResolvedValue({ content: "<p>prima</p>", title: "Nota" });
      prismaMock.membership.findMany.mockResolvedValue([{ userId: "u2" }]);

      await storeDocument(payload("cmudtvqtf0000p4twinbaqmen1", "org-b"));

      const { data } = prismaMock.notification.createMany.mock.calls[0][0];
      expect(data).toHaveLength(1);
      expect(data[0]).toMatchObject({ userId: "u2", type: "mention", organizationId: "org-b" });
    });

    it("la mention di un utente che non è membro dell'azienda non genera notifiche", async () => {
      renderMock.ydocToHtml.mockReturnValue(
        '<p>ciao <span data-type="mention" data-id="u9">@Altrove</span></p>',
      );
      prismaMock.note.findUnique.mockResolvedValue({ content: "<p>prima</p>", title: "Nota" });
      prismaMock.membership.findMany.mockResolvedValue([]);

      await storeDocument(payload("cmudtvqtf0000p4twinbaqmen2", "org-b"));

      expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
    });
  });
});
