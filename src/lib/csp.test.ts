import { afterEach, describe, expect, it, vi } from "vitest";

async function build(env: "production" | "development", captcha?: boolean, storage?: boolean) {
  vi.stubEnv("NODE_ENV", env);
  vi.resetModules();
  const { buildContentSecurityPolicy } = await import("./csp");
  return buildContentSecurityPolicy({ captcha, storage });
}

afterEach(() => vi.unstubAllEnvs());

describe("buildContentSecurityPolicy", () => {
  it("senza CAPTCHA e' la CSP di sempre (produzione)", async () => {
    vi.stubEnv("COLLAB_WS_ORIGIN", "");
    expect(await build("production")).toBe(
      "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self' data:",
    );
  });

  it("senza CAPTCHA, sviluppo: unsafe-eval e l'origine del websocket", async () => {
    vi.stubEnv("S3_ENDPOINT", "");
    vi.stubEnv("COLLAB_WS_ORIGIN", "ws://localhost:4366");
    const csp = await build("development");
    expect(csp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval';");
    expect(csp).toContain("connect-src 'self' ws://localhost:4366;");
    expect(csp).not.toContain("cloudflare");
    expect(csp).not.toContain("frame-src");
  });

  it("con il CAPTCHA: l'origine del provider in script-src, frame-src e connect-src", async () => {
    vi.stubEnv("S3_ENDPOINT", "");
    vi.stubEnv("COLLAB_WS_ORIGIN", "");
    const csp = await build("production", true);
    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com;");
    expect(csp).toContain("frame-src 'self' https://challenges.cloudflare.com;");
    expect(csp).toContain("connect-src 'self' https://challenges.cloudflare.com;");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("con lo storage S3: l'endpoint (path-style) o il sottodominio del bucket (virtual-host) in connect-src", async () => {
    vi.stubEnv("COLLAB_WS_ORIGIN", "");
    vi.stubEnv("S3_ENDPOINT", "https://fsn1.your-objectstorage.com");
    vi.stubEnv("S3_BUCKET", "files");
    vi.stubEnv("S3_FORCE_PATH_STYLE", "true");
    expect(await build("production", false, true)).toContain("connect-src 'self' https://fsn1.your-objectstorage.com;");
    vi.stubEnv("S3_FORCE_PATH_STYLE", "false");
    expect(await build("production", false, true)).toContain("connect-src 'self' https://files.fsn1.your-objectstorage.com;");
  });

  it("senza la richiesta dello storage, l'origine S3 non compare in connect-src", async () => {
    vi.stubEnv("COLLAB_WS_ORIGIN", "");
    vi.stubEnv("S3_ENDPOINT", "https://fsn1.your-objectstorage.com");
    expect(await build("production")).toContain("connect-src 'self';");
  });
});
