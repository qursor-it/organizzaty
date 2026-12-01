import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import * as noteFolderRepo from "./note-folder.repository";

/**
 * Integration test del repository cartelle note su PostgreSQL reale: il filtro
 * per sezione (`kind`) che separa l'albero della board Note da quello della
 * Knowledge Base. `createdById` è una FK libera: id sintetici, nessuna riga
 * User reale. Il cleanup cancella solo le cartelle create qui (per id).
 */

let folderIds: string[] = [];

afterEach(async () => {
  await prisma.noteFolder.deleteMany({ where: { id: { in: folderIds } } });
  folderIds = [];
});

function unique(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

describe("list / create — alberi separati per sezione", () => {
  it("una cartella KB compare solo nell'albero KB, una Note solo in quello Note", async () => {
    const actorId = `ZIntegTest-${unique()}`;
    const note = await noteFolderRepo.create({
      name: "Clienti",
      kind: "NOTE",
      parentId: null,
      createdById: actorId,
    });
    const kb = await noteFolderRepo.create({
      name: "Procedure",
      kind: "KNOWLEDGE",
      parentId: null,
      createdById: actorId,
    });
    folderIds.push(note.id, kb.id);

    expect(kb.kind).toBe("KNOWLEDGE");
    const noteTree = (await noteFolderRepo.list(actorId, "NOTE")).map((f) => f.id);
    const kbTree = (await noteFolderRepo.list(actorId, "KNOWLEDGE")).map((f) => f.id);
    expect(noteTree).toContain(note.id);
    expect(noteTree).not.toContain(kb.id);
    expect(kbTree).toContain(kb.id);
    expect(kbTree).not.toContain(note.id);
  });
});
