import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

const fakeProvider = {
  put: vi.fn(() => Promise.resolve()),
  get: vi.fn(() => Promise.resolve(Buffer.from("x"))),
  delete: vi.fn(() => Promise.resolve()),
  getUrl: vi.fn(() => null),
};

vi.mock("./file-folder.repository");
vi.mock("@/lib/storage", () => ({
  createStorageProvider: vi.fn(() => fakeProvider),
}));

import * as fileFolderRepo from "./file-folder.repository";
import {
  createFileFolder,
  deleteFileFolder,
  getFileFolder,
  moveFileFolder,
  renameFileFolder,
  reorderFileFolders,
  setFileFolderVisibility,
} from "./file-folder.service";
import type { FileFolderData } from "./file-folder.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const author: AuthUser = { id: "a1", role: Role.member, isActive: true };
const other: AuthUser = { id: "m1", role: Role.member, isActive: true };
const inactive: AuthUser = { id: "i1", role: Role.member, isActive: false };

function folder(over: Partial<FileFolderData> = {}): FileFolderData {
  return {
    id: "f1",
    name: "Contratti",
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

describe("createFileFolder", () => {
  it("utente inattivo non può creare cartelle", async () => {
    await expect(
      createFileFolder(inactive, { name: "X" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("cartella creata con parentId diventa una sottocartella", async () => {
    vi.mocked(fileFolderRepo.create).mockResolvedValue(
      folder({ createdById: other.id, parentId: "parent1" }),
    );
    await createFileFolder(other, { name: "Sub", parentId: "parent1" });
    expect(fileFolderRepo.create).toHaveBeenCalledWith({
      name: "Sub",
      parentId: "parent1",
      createdById: other.id,
    });
  });
});

describe("renameFileFolder", () => {
  it("cartella inesistente: NotFound sia per rename sia per delete", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(null);
    await expect(
      renameFileFolder(other, { id: "f1", name: "Nuovo nome" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteFileFolder(author, { id: "f1" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("qualsiasi utente attivo può rinominare (area condivisa)", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder());
    vi.mocked(fileFolderRepo.update).mockResolvedValue(folder({ name: "Nuovo nome" }));
    const result = await renameFileFolder(other, { id: "f1", name: "Nuovo nome" });
    expect(fileFolderRepo.update).toHaveBeenCalledWith("f1", "Nuovo nome");
    expect(result.name).toBe("Nuovo nome");
  });
});

describe("deleteFileFolder", () => {
  it("un altro member non può eliminare la cartella di qualcun altro", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    await expect(deleteFileFolder(other, { id: "f1" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(fileFolderRepo.softDelete).not.toHaveBeenCalled();
  });

  it("il creatore elimina la cartella: i file risalgono di un livello, storage intatto", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    await deleteFileFolder(author, { id: "f1" });
    expect(fileFolderRepo.softDelete).toHaveBeenCalledWith("f1");
    expect(fileFolderRepo.softDeleteCascade).not.toHaveBeenCalled();
    expect(fakeProvider.delete).not.toHaveBeenCalled();
  });

  it("owner può eliminare la cartella di un altro utente", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    await deleteFileFolder(owner, { id: "f1" });
    expect(fileFolderRepo.softDelete).toHaveBeenCalledWith("f1");
  });

  it("deleteContents=true elimina il sottoalbero e gli oggetti dei file dallo storage", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    vi.mocked(fileFolderRepo.collectSubtreeIds).mockResolvedValue(["f1", "f2"]);
    vi.mocked(fileFolderRepo.listFilesInFolders).mockResolvedValue([
      { id: "at1", storageKey: "files/uno.pdf" },
      { id: "at2", storageKey: "files/due.png" },
    ]);

    await deleteFileFolder(author, { id: "f1", deleteContents: true });

    expect(fileFolderRepo.listFilesInFolders).toHaveBeenCalledWith(["f1", "f2"]);
    expect(fakeProvider.delete).toHaveBeenCalledTimes(2);
    expect(fakeProvider.delete).toHaveBeenNthCalledWith(1, "files/uno.pdf");
    expect(fakeProvider.delete).toHaveBeenNthCalledWith(2, "files/due.png");
    expect(fileFolderRepo.softDeleteCascade).toHaveBeenCalledWith(["f1", "f2"]);
    expect(fileFolderRepo.softDelete).not.toHaveBeenCalled();
  });

  it("un errore dello storage non blocca la cancellazione degli altri file né quella a DB", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ createdById: author.id }));
    vi.mocked(fileFolderRepo.collectSubtreeIds).mockResolvedValue(["f1"]);
    vi.mocked(fileFolderRepo.listFilesInFolders).mockResolvedValue([
      { id: "at1", storageKey: "files/sparito.pdf" },
      { id: "at2", storageKey: "files/ok.png" },
    ]);
    fakeProvider.delete.mockRejectedValueOnce(new NotFoundError("File non trovato"));

    await deleteFileFolder(author, { id: "f1", deleteContents: true });

    expect(fakeProvider.delete).toHaveBeenCalledTimes(2);
    expect(fileFolderRepo.softDeleteCascade).toHaveBeenCalledWith(["f1"]);
  });
});

describe("moveFileFolder", () => {
  it("cartella inesistente, di sorgente o di destinazione (nested): NotFound", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(null);
    await expect(
      moveFileFolder(other, { id: "f1", parentId: null }),
    ).rejects.toBeInstanceOf(NotFoundError);

    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ id: "f1" }));
    vi.mocked(fileFolderRepo.list).mockResolvedValue([folder({ id: "f1" })]);
    await expect(
      moveFileFolder(other, { id: "f1", parentId: "does-not-exist" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("non può spostare una cartella dentro se stessa", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ id: "f1" }));
    vi.mocked(fileFolderRepo.list).mockResolvedValue([folder({ id: "f1" })]);
    await expect(
      moveFileFolder(other, { id: "f1", parentId: "f1" }),
    ).rejects.toThrow();
    expect(fileFolderRepo.move).not.toHaveBeenCalled();
  });

  it("non può spostare una cartella dentro una propria sottocartella", async () => {
    // f1 (radice) > f2 (figlia di f1) — spostare f1 dentro f2 creerebbe un ciclo.
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ id: "f1", parentId: null }));
    vi.mocked(fileFolderRepo.list).mockResolvedValue([
      folder({ id: "f1", parentId: null }),
      folder({ id: "f2", parentId: "f1" }),
    ]);
    await expect(
      moveFileFolder(other, { id: "f1", parentId: "f2" }),
    ).rejects.toThrow();
    expect(fileFolderRepo.move).not.toHaveBeenCalled();
  });

  it("spostamento valido va a buon fine", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ id: "f1", parentId: null }));
    vi.mocked(fileFolderRepo.list).mockResolvedValue([
      folder({ id: "f1", parentId: null }),
      folder({ id: "f2", parentId: null }),
    ]);
    await moveFileFolder(other, { id: "f1", parentId: "f2" });
    expect(fileFolderRepo.move).toHaveBeenCalledWith("f1", "f2");
  });

  it("spostare a primo livello (parentId null) è sempre valido", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(folder({ id: "f1", parentId: "f2" }));
    await moveFileFolder(other, { id: "f1", parentId: null });
    expect(fileFolderRepo.move).toHaveBeenCalledWith("f1", null);
  });
});

describe("reorderFileFolders", () => {
  it("id di cartella inesistente viene rifiutato", async () => {
    vi.mocked(fileFolderRepo.list).mockResolvedValue([folder({ id: "f1" })]);
    await expect(
      reorderFileFolders(other, { parentId: null, orderedIds: ["f1", "ghost"] }),
    ).rejects.toThrow();
    expect(fileFolderRepo.reorder).not.toHaveBeenCalled();
  });

  it("riordina correttamente le cartelle valide", async () => {
    vi.mocked(fileFolderRepo.list).mockResolvedValue([
      folder({ id: "f1" }),
      folder({ id: "f2" }),
    ]);
    await reorderFileFolders(other, { parentId: null, orderedIds: ["f2", "f1"] });
    expect(fileFolderRepo.reorder).toHaveBeenCalledWith(null, ["f2", "f1"]);
  });
});

describe("visibilità cartelle", () => {
  it("getFileFolder: NotFound se la catena di antenati non è visibile", async () => {
    // `child` è direttamente visibile ma suo padre `hidden` non è nell'insieme
    // visibile → il pruning lo scarta (vedi pruneOrphans in lib/folder-tree).
    vi.mocked(fileFolderRepo.list).mockResolvedValue([
      folder({ id: "child", parentId: "hidden" }),
    ]);
    await expect(getFileFolder(other, "child")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("getFileFolder: ritorna la cartella effettivamente visibile", async () => {
    vi.mocked(fileFolderRepo.list).mockResolvedValue([folder({ id: "root", parentId: null })]);
    const f = await getFileFolder(other, "root");
    expect(f.id).toBe("root");
  });

  it("rename/delete di cartella privata altrui: NotFound (non la vede)", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(
      folder({ createdById: author.id, isPublic: false }),
    );
    await expect(
      renameFileFolder(other, { id: "f1", name: "X" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteFileFolder(other, { id: "f1" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fileFolderRepo.softDelete).not.toHaveBeenCalled();
  });

  it("solo il creatore imposta la visibilità della cartella", async () => {
    vi.mocked(fileFolderRepo.findById).mockResolvedValue(
      folder({ createdById: author.id, isPublic: true }),
    );
    // `other` vede la cartella pubblica ma non è il creatore → non può condividerla.
    await expect(
      setFileFolderVisibility(other, "f1", { isPublic: false, allowedViewerIds: [] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    vi.mocked(fileFolderRepo.setVisibility).mockResolvedValue(
      folder({ createdById: author.id, isPublic: false, allowedViewerIds: ["m1"] }),
    );
    await setFileFolderVisibility(author, "f1", {
      isPublic: false,
      allowedViewerIds: ["m1"],
    });
    expect(fileFolderRepo.setVisibility).toHaveBeenCalledWith("f1", {
      isPublic: false,
      allowedViewerIds: ["m1"],
    });
  });
});
