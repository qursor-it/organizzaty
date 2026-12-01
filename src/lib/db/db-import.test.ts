import { afterEach, describe, expect, it, vi } from "vitest";

describe("import di db.ts", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it("non lancia senza nessun DATABASE_URL*", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("DATABASE_URL_APP", "");
    vi.stubEnv("DATABASE_URL_PLATFORM", "");
    vi.resetModules();
    await expect(import("@/lib/db")).resolves.toBeDefined();
  });
});
