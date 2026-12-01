import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyArchiveMigration, listMigrations, MULTI_ORG_FIRST } from "./import.migrations";

const available = ["20260618051415_init", MULTI_ORG_FIRST, "20261010090200_lowercase_emails"];

describe("classifyArchiveMigration", () => {
  it("accetta un nome noto da MULTI_ORG_FIRST in poi", () => {
    expect(classifyArchiveMigration(MULTI_ORG_FIRST, available)).toBe("ok");
    expect(classifyArchiveMigration("20261010090200_lowercase_emails", available)).toBe("ok");
  });
  it("rifiuta un nome prima di MULTI_ORG_FIRST", () => {
    expect(classifyArchiveMigration("20260618051415_init", available)).toBe("older-than-multi-org");
  });
  it("rifiuta un nome dopo l'ultimo", () => {
    expect(classifyArchiveMigration("20271231000000_future", available)).toBe("newer-than-cloud");
  });
  it("rifiuta un nome non riconosciuto", () => {
    expect(classifyArchiveMigration("boh", available)).toBe("unknown");
  });
});

describe("listMigrations", () => {
  it("ignora migration_lock.toml e ordina", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mig-"));
    await mkdir(join(dir, "20260102000000_b"));
    await mkdir(join(dir, "20260101000000_a"));
    await writeFile(join(dir, "migration_lock.toml"), "x");
    expect(await listMigrations(dir)).toEqual(["20260101000000_a", "20260102000000_b"]);
  });
});
