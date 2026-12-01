import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildDesktopArchive } from "@/tests/fixtures/desktop-archive";
import { openArchive } from "./import.archive";
import { checkManifest } from "./import.checks";
import { listMigrations } from "./import.migrations";

async function withArchive<T>(options: Parameters<typeof buildDesktopArchive>[0], fn: (zipPath: string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), "import-archive-it-"));
  try {
    const built = await buildDesktopArchive({ ...options, outPath: join(dir, "archive.zip") });
    return await fn(built.zipPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("openArchive con archivi tipo desktop", () => {
  it("archivio valido: manifest accettato dal controllo di versione", async () => {
    await withArchive({}, async (zipPath) => {
      const r = await openArchive(zipPath);
      const migrations = await listMigrations();
      const m = checkManifest(r.manifest, { migrations });
      expect(m.format).toBe(1);
    });
  }, 120_000);

  it("zip bomba e voce doppia: corrupt", async () => {
    await withArchive({ zipBomb: true }, (p) => expect(openArchive(p)).rejects.toMatchObject({ importCode: "corrupt" }));
    await withArchive({ duplicateEntry: true }, (p) => expect(openArchive(p)).rejects.toMatchObject({ importCode: "corrupt" }));
  }, 120_000);
});
