import { describe, expect, it } from "vitest";
import { mapKey, planFiles } from "./import.files";

const NEW = "org-nuova";

describe("mapKey", () => {
  it.each([
    ["org/default-organization/files/u.txt", "org/org-nuova/files/u.txt"],
    ["org/default-organization/clients/c1/u.txt", "org/org-nuova/clients/c1/u.txt"],
    ["org/default-organization/settings/brand-logo-u.png", "org/org-nuova/settings/brand-logo-u.png"],
    ["org/default-organization/users/u1/signature-u.png", "org/org-nuova/users/u1/signature-u.png"],
    ["org/default-organization/quotes/q1/versions/2/preventivo.pdf", "org/org-nuova/quotes/q1/versions/2/preventivo.pdf"],
    ["quotes/q1/versions/1/preventivo.pdf", "org/org-nuova/quotes/q1/versions/1/preventivo.pdf"],
    ["org/altra/x.txt", "org/org-nuova/x.txt"],
  ])("%s", (key, expected) => {
    expect(mapKey(key, NEW)).toBe(expected);
    expect(mapKey(key, NEW)).toBe(expected);
  });

  it.each(["", "../x", "org/a/../../x", "org/a/x\\y", "C:/x", "a:b", "org//x", "a//b", "imports/x", "org/a/imports/x", "org/a/imports/sub/x.zip", "a/./b", "a\0b", "/abs", "org/a", "org/a/"])(
    "rifiuta %j",
    (key) => {
      expect(() => mapKey(key, NEW)).toThrowError(expect.objectContaining({ importCode: "corrupt" }));
    },
  );
});

describe("planFiles", () => {
  const src = { table: "Attachment", column: "storageKey" };
  const referenced = new Map([
    ["org/default-organization/files/a.txt", src],
    ["quotes/q/versions/1/p.pdf", src],
  ]);
  const entries = [
    { name: "org/", size: 0 },
    { name: "org/default-organization/files/a.txt", size: 5 },
    { name: "quotes/q/versions/1/p.pdf", size: 7 },
    { name: "org/default-organization/files/orfano.txt", size: 1 },
  ];

  it("carica i referenziati presenti, ignora cartelle e conta gli orfani", () => {
    const plan = planFiles({ fileEntries: entries, referenced, edition: "team", newOrgId: NEW });
    expect(plan.files.map((f) => [f.mappedKey, f.size])).toEqual([
      ["org/org-nuova/files/a.txt", 5],
      ["org/org-nuova/quotes/q/versions/1/p.pdf", 7],
    ]);
    expect(plan.missingCount).toBe(0);
    expect(plan.unreferencedCount).toBe(1);
    expect(plan.warnings).toHaveLength(1);
  });

  it("due chiavi dell'archivio sulla stessa chiave nuova: corrupt", () => {
    const refs = new Map([
      ["org/a/files/x.txt", src],
      ["org/b/files/x.txt", src],
    ]);
    const fileEntries = [{ name: "org/a/files/x.txt", size: 1 }, { name: "org/b/files/x.txt", size: 1 }];
    expect(() => planFiles({ fileEntries, referenced: refs, edition: "team", newOrgId: NEW })).toThrowError(
      expect.objectContaining({ importCode: "corrupt" }),
    );
  });

  it("file mancante: errore in local-offline, avviso in team", () => {
    const partial = entries.filter((e) => e.name !== "quotes/q/versions/1/p.pdf");
    expect(() => planFiles({ fileEntries: partial, referenced, edition: "local-offline", newOrgId: NEW })).toThrowError(
      expect.objectContaining({ importCode: "file-missing", message: expect.stringContaining("1 file mancante") }),
    );
    const plan = planFiles({ fileEntries: partial, referenced, edition: "team", newOrgId: NEW });
    expect(plan.missingCount).toBe(1);
    expect(plan.warnings).toContain("1 file mancante nell'archivio");
  });

  it("chiave nominata non valida: corrupt", () => {
    expect(() =>
      planFiles({ fileEntries: [], referenced: new Map([["../x", src]]), edition: "team", newOrgId: NEW }),
    ).toThrowError(expect.objectContaining({ importCode: "corrupt" }));
  });
});
