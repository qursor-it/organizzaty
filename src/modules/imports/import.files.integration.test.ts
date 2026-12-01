import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { openArchive } from "./import.archive";
import { planFiles, referencedKeys } from "./import.files";
import { listMigrations } from "./import.migrations";
import { createImportScratch, dropImportScratch, restoreDump, upgradeScratch } from "./import.scratch";

const NEW = "org-nuova";
const dirs: string[] = [];
const scratches: string[] = [];

afterAll(async () => {
  for (const n of scratches) await dropImportScratch(n).catch(() => undefined);
  for (const d of dirs) await rm(d, { recursive: true, force: true }).catch(() => undefined);
}, 120_000);

describe("chiavi e piano dei file su un archivio tipo desktop", () => {
  it("referencedKeys e planFiles: tutto presente, legacy sotto il prefisso, variante con un file mancante", async () => {
    const dir = await mkdtemp(join(tmpdir(), "import-files-it-"));
    dirs.push(dir);
    const built = await buildDesktopArchive({ outPath: join(dir, "a.zip") });
    const opened = await openArchive(built.zipPath);
    const s = await createImportScratch(`files${Date.now()}`);
    scratches.push(s.name);
    await restoreDump(s, opened.dumpPath);
    await upgradeScratch(s, await listMigrations());

    const referenced = await referencedKeys(s, "local-owner");
    expect([...referenced.keys()].sort()).toEqual(Object.keys(built.expected.files).sort());
    expect(referenced.get("quotes/quote-2/versions/1/preventivo.pdf")).toEqual({ table: "QuotePdf", column: "storageKey" });

    const plan = planFiles({ fileEntries: opened.fileEntries, referenced, edition: "local-offline", newOrgId: NEW });
    expect(plan.files).toHaveLength(referenced.size);
    expect(plan.missingCount).toBe(0);
    expect(plan.files.every((f) => f.mappedKey.startsWith(`org/${NEW}/`))).toBe(true);
    expect(plan.files.map((f) => f.mappedKey)).toContain(`org/${NEW}/quotes/quote-2/versions/1/preventivo.pdf`);

    const partial = opened.fileEntries.filter((e) => e.name !== "quotes/quote-2/versions/1/preventivo.pdf");
    expect(() => planFiles({ fileEntries: partial, referenced, edition: "local-offline", newOrgId: NEW })).toThrowError(
      expect.objectContaining({ importCode: "file-missing" }),
    );
    const team = planFiles({ fileEntries: partial, referenced, edition: "team", newOrgId: NEW });
    expect(team.missingCount).toBe(1);
    expect(team.warnings).toContain("1 file mancante nell'archivio");
  }, 240_000);
});
