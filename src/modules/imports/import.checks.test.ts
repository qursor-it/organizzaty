import { describe, expect, it } from "vitest";
import { checkManifest } from "./import.checks";
import { MULTI_ORG_FIRST } from "./import.migrations";

const migrations = ["20260101000000_old", MULTI_ORG_FIRST, "20261010100000_next"];
const collation = { collate: "en_US.utf8", ctype: "en_US.utf8" };
const cloud = { migrations };
const manifest = (over: Record<string, unknown> = {}) => ({
  format: 1,
  edition: "local-offline",
  appVersion: "1.0.0",
  lastMigration: "20261010100000_next",
  collation,
  ownerId: null,
  createdAt: "2026-10-01T10:00:00Z",
  ...over,
});
const code = (m: unknown) => {
  try {
    checkManifest(m, cloud);
  } catch (e) {
    return (e as { importCode: string }).importCode;
  }
  return "ok";
};

describe("checkManifest", () => {
  it("accetta un manifest valido", () => expect(code(manifest())).toBe("ok"));
  it("chiavi in piu' o non oggetto: not-an-archive", () => {
    expect(code(manifest({ extra: 1 }))).toBe("not-an-archive");
    expect(code("x")).toBe("not-an-archive");
  });
  it("format 2: format-unsupported", () => expect(code(manifest({ format: 2 }))).toBe("format-unsupported"));
  it("edizione sconosciuta: edition-unsupported", () => expect(code(manifest({ edition: "x" }))).toBe("edition-unsupported"));
  it("migration vecchia, nuova o sconosciuta", () => {
    expect(code(manifest({ lastMigration: "20260101000000_old" }))).toBe("older-than-multi-org");
    expect(code(manifest({ lastMigration: "29991231000000_future" }))).toBe("newer-version");
    expect(code(manifest({ lastMigration: "boh" }))).toBe("newer-version");
  });
  it("collation diversa (locale di Windows): ignorata", () => {
    expect(code(manifest({ collation: { collate: "English_United States.1252", ctype: "English_United States.1252" } }))).toBe("ok");
  });
});
