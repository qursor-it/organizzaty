import { describe, expect, it } from "vitest";
import { filterSlashItems, SLASH_ITEMS } from "./slash-items";

const ids = (query: string, ctx = {}) => filterSlashItems(SLASH_ITEMS, query, ctx).map((i) => i.id);

describe("filterSlashItems", () => {
  it.each([
    ["titolo italiano", "tito", ["heading1", "heading2", "heading3"]],
    ["alias inglese", "heading", ["heading1", "heading2", "heading3"]],
    ["alias breve", "h2", ["heading2"]],
    ["accenti e maiuscole ignorati", "TABELLA", ["table"]],
    ["nessun match", "zzz", []],
  ])("%s", (_label, query, expected) => {
    expect(ids(query)).toEqual(expected);
  });

  it("i match a inizio parola vengono prima delle sottostringhe", () => {
    // "lista" inizia due voci; "ista" è solo sottostringa delle stesse.
    expect(ids("num")[0]).toBe("orderedList");
    expect(ids("dice")).toEqual(["codeBlock"]);
  });

  it("l'immagine compare solo se l'editor ha la config di upload", () => {
    expect(ids("")).not.toContain("image");
    expect(ids("", { imageUpload: { entityType: "Note", entityId: "n1" } })).toContain("image");
  });
});
