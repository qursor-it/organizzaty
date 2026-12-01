import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePgUrl, pgConnectionArgs, pgTool } from "./pg-tools";

const URL = "postgresql://hub_export:s3gr3ta@127.0.0.1:15432/hub?schema=public";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("pgConnectionArgs", () => {
  it("mette la password solo nell'ambiente", () => {
    const { args, env } = pgConnectionArgs(URL);
    expect(args).toEqual(["-h", "127.0.0.1", "-p", "15432", "-U", "hub_export", "-d", "hub"]);
    expect(args.join(" ")).not.toContain("s3gr3ta");
    expect(env).toEqual({ PGPASSWORD: "s3gr3ta" });
    expect(parsePgUrl(URL).database).toBe("hub");
  });
});

describe("pgTool", () => {
  it("rifiuta una password sulla riga di comando", async () => {
    const bad = [
      ["--dbname=postgresql://u:pw@h/db"],
      ["-d", "postgres://u:pw@h:5432/db"],
      ["host=h user=u password=pw dbname=db"],
      ["--password=pw"],
      ["PGPASSWORD=pw"],
    ];
    for (const args of bad) {
      await expect(pgTool("pg_dump", args, { url: URL })).rejects.toThrow(/Password sulla riga di comando/);
    }
  });

  it("segnala che lo strumento non c'e', con il suggerimento di PG_BIN_DIR", async () => {
    const empty = mkdtempSync(join(tmpdir(), "pg-tools-vuoto-"));
    try {
      vi.stubEnv("PG_BIN_DIR", empty);
      vi.stubEnv("PATH", empty);
      vi.stubEnv("Path", empty);
      await expect(pgTool("pg_dump", ["--version"], { url: URL })).rejects.toThrow(/pg_dump non trovato: imposta PG_BIN_DIR/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
