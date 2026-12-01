import { describe, it, expect } from "vitest";
import {
  ancestorIds,
  buildFolderTree,
  flattenFolderTree,
  folderPathLabel,
  parentFolderName,
  pruneOrphans,
  rollupFolderCounts,
  type FolderLike,
} from "./folder-tree";

function folder(id: string, parentId: string | null, name = id): FolderLike {
  return { id, name, parentId, sortOrder: 0, createdAt: new Date("2025-01-01") };
}

/** Alberello condiviso dai test: root > child > grandchild, più `sibling` a primo livello. */
const tree = [
  folder("root", null, "Progetti"),
  folder("child", "root", "2025"),
  folder("grandchild", "child", "Q1"),
  folder("sibling", null, "Archivio"),
];

describe("buildFolderTree", () => {
  it("annida i figli sotto il genitore assegnando la profondità", () => {
    const nodes = buildFolderTree(tree);
    expect(nodes.map((n) => n.id)).toEqual(["root", "sibling"]);
    expect(nodes[0].depth).toBe(0);
    expect(nodes[0].children[0].id).toBe("child");
    expect(nodes[0].children[0].depth).toBe(1);
    expect(nodes[0].children[0].children[0].depth).toBe(2);
  });

  it("una cartella con genitore assente resta fuori dall'albero", () => {
    // Difesa in profondità: chi costruisce l'albero riceve già l'insieme prunato,
    // ma un genitore mancante non deve far sparire silenziosamente l'intero elenco.
    const nodes = buildFolderTree([folder("root", null), folder("orfana", "assente")]);
    expect(flattenFolderTree(nodes).map((n) => n.id)).toEqual(["root"]);
  });
});

describe("flattenFolderTree", () => {
  it("appiattisce in ordine depth-first", () => {
    const flat = flattenFolderTree(buildFolderTree(tree));
    expect(flat.map((n) => n.id)).toEqual(["root", "child", "grandchild", "sibling"]);
  });
});

describe("rollupFolderCounts", () => {
  it("somma il conteggio proprio e quello di tutti i discendenti", () => {
    const counts = rollupFolderCounts(buildFolderTree(tree), {
      root: 1,
      child: 2,
      grandchild: 3,
    });
    expect(counts.get("grandchild")).toBe(3);
    expect(counts.get("child")).toBe(5);
    expect(counts.get("root")).toBe(6);
    // Cartella senza conteggio diretto né discendenti: zero, non undefined.
    expect(counts.get("sibling")).toBe(0);
  });
});

describe("percorso e antenati", () => {
  it("folderPathLabel costruisce il percorso completo dalla radice", () => {
    expect(folderPathLabel(tree, "grandchild")).toBe("Progetti / 2025 / Q1");
    expect(folderPathLabel(tree, null)).toBeNull();
    expect(folderPathLabel(tree, "assente")).toBeNull();
  });

  it("parentFolderName dà solo il genitore diretto, null a primo livello", () => {
    expect(parentFolderName(tree, "grandchild")).toBe("2025");
    expect(parentFolderName(tree, "root")).toBeNull();
  });

  it("ancestorIds risale la catena dal genitore alla radice", () => {
    expect(ancestorIds(tree, "grandchild")).toEqual(["child", "root"]);
    expect(ancestorIds(tree, "root")).toEqual([]);
  });
});

describe("pruneOrphans", () => {
  it("scarta le cartelle il cui antenato non è visibile, a cascata", () => {
    // `figlia` è direttamente visibile ma il suo genitore `privata` non è
    // nell'insieme → cade, e con lei `nipote` che dipendeva da `figlia`.
    const visible = [
      folder("root", null),
      folder("figlia", "privata"),
      folder("nipote", "figlia"),
    ];
    expect(pruneOrphans(visible).map((f) => f.id)).toEqual(["root"]);
  });

  it("lascia intatta una catena interamente visibile", () => {
    expect(pruneOrphans(tree).map((f) => f.id)).toEqual([
      "root",
      "child",
      "grandchild",
      "sibling",
    ]);
  });
});
