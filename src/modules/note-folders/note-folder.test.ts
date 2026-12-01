import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./note-folder.repository");

import * as noteFolderRepo from "./note-folder.repository";
import {
  createNoteFolder,
  deleteNoteFolder,
  getNoteFolder,
  listNoteFolders,
  moveNoteFolder,
  renameNoteFolder,
  reorderNoteFolders,
  setNoteFolderVisibility,
} from "./note-folder.service";
import type { NoteFolderData } from "./note-folder.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const author: AuthUser = { id: "a1", role: Role.member, isActive: true };
const other: AuthUser = { id: "m1", role: Role.member, isActive: true };
const inactive: AuthUser = { id: "i1", role: Role.member, isActive: false };

function folder(over: Partial<NoteFolderData> = {}): NoteFolderData {
  return {
    id: "f1",
    name: "Progetti",
    kind: "NOTE",
    parentId: null,
    createdById: "a1",
    sortOrder: 0,
    isPublic: true,
    allowedViewerIds: [],
    createdAt: new Date(),
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("createNoteFolder", () => {
  it("utente inattivo non può creare cartelle", async () => {
    await expect(
      createNoteFolder(inactive, { name: "X" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("qualsiasi utente attivo può creare una cartella", async () => {
    vi.mocked(noteFolderRepo.create).mockResolvedValue(folder({ createdById: other.id }));
    const result = await createNoteFolder(other, { name: "Progetti" });
    expect(noteFolderRepo.create).toHaveBeenCalledWith({
      name: "Progetti",
      kind: "NOTE",
      parentId: null,
      createdById: other.id,
    });
    expect(result.name).toBe("Progetti");
  });

  it("una cartella di primo livello nasce nella sezione richiesta (Knowledge Base)", async () => {
    vi.mocked(noteFolderRepo.create).mockResolvedValue(folder({ kind: "KNOWLEDGE" }));
    await createNoteFolder(other, { name: "Procedure", kind: "KNOWLEDGE" });
    expect(noteFolderRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "KNOWLEDGE", parentId: null }),
    );
  });

  it("una sottocartella eredita la sezione del padre", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(
      folder({ id: "parent1", kind: "KNOWLEDGE" }),
    );
    vi.mocked(noteFolderRepo.create).mockResolvedValue(
      folder({ createdById: other.id, parentId: "parent1", kind: "KNOWLEDGE" }),
    );
    await createNoteFolder(other, { name: "Sub", parentId: "parent1" });
    expect(noteFolderRepo.create).toHaveBeenCalledWith({
      name: "Sub",
      kind: "KNOWLEDGE",
      parentId: "parent1",
      createdById: other.id,
    });
  });

  it("sottocartella con una sezione diversa da quella del padre: ValidationError", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "parent1", kind: "NOTE" }));
    await expect(
      createNoteFolder(other, { name: "Sub", parentId: "parent1", kind: "KNOWLEDGE" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(noteFolderRepo.create).not.toHaveBeenCalled();
  });

  it("padre inesistente o privato altrui: NotFound", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(
      folder({ id: "parent1", createdById: author.id, isPublic: false }),
    );
    await expect(
      createNoteFolder(other, { name: "Sub", parentId: "parent1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteFolderRepo.create).not.toHaveBeenCalled();
  });
});

describe("renameNoteFolder", () => {
  it("cartella inesistente: NotFound sia per rename sia per delete", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(null);
    await expect(
      renameNoteFolder(other, { id: "f1", name: "Nuovo nome" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteNoteFolder(author, { id: "f1" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("qualsiasi utente attivo può rinominare (board condivisa)", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder());
    vi.mocked(noteFolderRepo.update).mockResolvedValue(folder({ name: "Nuovo nome" }));
    const result = await renameNoteFolder(other, { id: "f1", name: "Nuovo nome" });
    expect(noteFolderRepo.update).toHaveBeenCalledWith("f1", "Nuovo nome");
    expect(result.name).toBe("Nuovo nome");
  });
});

describe("deleteNoteFolder", () => {
  // "cartella inesistente" per delete è coperto in describe("renameNoteFolder"),
  // in fusione con lo stesso caso per rename.
  it("un altro member non può eliminare la cartella di qualcun altro", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    await expect(deleteNoteFolder(other, { id: "f1" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(noteFolderRepo.softDelete).not.toHaveBeenCalled();
  });

  it("il creatore può eliminare la propria cartella (tiene il contenuto)", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    await deleteNoteFolder(author, { id: "f1" });
    expect(noteFolderRepo.softDelete).toHaveBeenCalledWith("f1");
    expect(noteFolderRepo.softDeleteCascade).not.toHaveBeenCalled();
  });

  it("deleteContents=true elimina anche il contenuto (cascade)", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    await deleteNoteFolder(author, { id: "f1", deleteContents: true });
    expect(noteFolderRepo.softDeleteCascade).toHaveBeenCalledWith("f1");
    expect(noteFolderRepo.softDelete).not.toHaveBeenCalled();
  });

  it("owner può eliminare la cartella di un altro utente", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    await deleteNoteFolder(owner, { id: "f1" });
    expect(noteFolderRepo.softDelete).toHaveBeenCalledWith("f1");
  });
});

describe("moveNoteFolder", () => {
  it("cartella inesistente, di sorgente o di destinazione (nested): NotFound", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(null);
    await expect(
      moveNoteFolder(other, { id: "f1", parentId: null }),
    ).rejects.toBeInstanceOf(NotFoundError);

    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1" }));
    vi.mocked(noteFolderRepo.list).mockResolvedValue([folder({ id: "f1" })]);
    await expect(
      moveNoteFolder(other, { id: "f1", parentId: "does-not-exist" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("non può spostare una cartella dentro se stessa", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1" }));
    vi.mocked(noteFolderRepo.list).mockResolvedValue([folder({ id: "f1" })]);
    await expect(
      moveNoteFolder(other, { id: "f1", parentId: "f1" }),
    ).rejects.toThrow();
    expect(noteFolderRepo.move).not.toHaveBeenCalled();
  });

  it("non può spostare una cartella dentro una propria sottocartella", async () => {
    // f1 (root) > f2 (figlia di f1) — spostare f1 dentro f2 creerebbe un ciclo.
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1", parentId: null }));
    vi.mocked(noteFolderRepo.list).mockResolvedValue([
      folder({ id: "f1", parentId: null }),
      folder({ id: "f2", parentId: "f1" }),
    ]);
    await expect(
      moveNoteFolder(other, { id: "f1", parentId: "f2" }),
    ).rejects.toThrow();
    expect(noteFolderRepo.move).not.toHaveBeenCalled();
  });

  it("spostamento valido va a buon fine", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1", parentId: null }));
    vi.mocked(noteFolderRepo.list).mockResolvedValue([
      folder({ id: "f1", parentId: null }),
      folder({ id: "f2", parentId: null }),
    ]);
    await moveNoteFolder(other, { id: "f1", parentId: "f2" });
    expect(noteFolderRepo.move).toHaveBeenCalledWith("f1", "f2");
  });

  it("la destinazione deve stare nell'albero della stessa sezione", async () => {
    const all = [
      folder({ id: "kb1", kind: "KNOWLEDGE" }),
      folder({ id: "n1", kind: "NOTE" }),
    ];
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(all[0]);
    vi.mocked(noteFolderRepo.list).mockImplementation(async (_actorId, kind) =>
      all.filter((f) => f.kind === kind),
    );
    await expect(
      moveNoteFolder(other, { id: "kb1", parentId: "n1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteFolderRepo.move).not.toHaveBeenCalled();
  });

  it("spostare a primo livello (parentId null) è sempre valido", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(folder({ id: "f1", parentId: "f2" }));
    await moveNoteFolder(other, { id: "f1", parentId: null });
    expect(noteFolderRepo.move).toHaveBeenCalledWith("f1", null);
  });
});

describe("reorderNoteFolders", () => {
  it("id di cartella inesistente viene rifiutato", async () => {
    vi.mocked(noteFolderRepo.list).mockResolvedValue([folder({ id: "f1" })]);
    await expect(
      reorderNoteFolders(other, { parentId: null, orderedIds: ["f1", "ghost"] }),
    ).rejects.toThrow();
    expect(noteFolderRepo.reorder).not.toHaveBeenCalled();
  });

  it("riordina correttamente le cartelle valide", async () => {
    vi.mocked(noteFolderRepo.list).mockResolvedValue([
      folder({ id: "f1" }),
      folder({ id: "f2" }),
    ]);
    await reorderNoteFolders(other, { parentId: null, orderedIds: ["f2", "f1"] });
    expect(noteFolderRepo.reorder).toHaveBeenCalledWith(null, ["f2", "f1"]);
  });

  it("padre di destinazione inesistente nell'albero: NotFound", async () => {
    vi.mocked(noteFolderRepo.list).mockResolvedValue([folder({ id: "f1" })]);
    await expect(
      reorderNoteFolders(other, { parentId: "ghost", orderedIds: ["f1"] }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(noteFolderRepo.reorder).not.toHaveBeenCalled();
  });
});

describe("visibilità cartelle", () => {
  it("listNoteFolders pruna gli orfani (antenato non visibile)", async () => {
    // `child` è direttamente visibile ma suo padre `hidden` non è nell'insieme
    // visibile → child viene scartato (catena non visibile).
    vi.mocked(noteFolderRepo.list).mockResolvedValue([
      folder({ id: "root", parentId: null }),
      folder({ id: "child", parentId: "hidden" }),
    ]);
    const result = await listNoteFolders(other);
    expect(result.map((f) => f.id)).toEqual(["root"]);
  });

  it("getNoteFolder: NotFound se la catena non è visibile", async () => {
    vi.mocked(noteFolderRepo.list).mockResolvedValue([
      folder({ id: "child", parentId: "hidden" }),
    ]);
    await expect(getNoteFolder(other, "child")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("getNoteFolder: ritorna la cartella effettivamente visibile", async () => {
    vi.mocked(noteFolderRepo.list).mockResolvedValue([folder({ id: "root", parentId: null })]);
    const f = await getNoteFolder(other, "root");
    expect(f.id).toBe("root");
  });

  it("rename/delete di cartella privata altrui: NotFound (non la vede)", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(
      folder({ createdById: author.id, isPublic: false }),
    );
    await expect(
      renameNoteFolder(other, { id: "f1", name: "X" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteNoteFolder(other, { id: "f1" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(noteFolderRepo.softDelete).not.toHaveBeenCalled();
  });

  it("solo il creatore imposta la visibilità della cartella", async () => {
    vi.mocked(noteFolderRepo.findById).mockResolvedValue(
      folder({ createdById: author.id, isPublic: true }),
    );
    // `other` vede la cartella pubblica ma non è il creatore → non può condividerla.
    await expect(
      setNoteFolderVisibility(other, "f1", { isPublic: false, allowedViewerIds: [] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    vi.mocked(noteFolderRepo.setVisibility).mockResolvedValue(
      folder({ createdById: author.id, isPublic: false, allowedViewerIds: ["m1"] }),
    );
    await setNoteFolderVisibility(author, "f1", {
      isPublic: false,
      allowedViewerIds: ["m1"],
    });
    expect(noteFolderRepo.setVisibility).toHaveBeenCalledWith("f1", {
      isPublic: false,
      allowedViewerIds: ["m1"],
    });
  });
});
