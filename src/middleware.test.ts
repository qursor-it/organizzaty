import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("middleware: CSP del CAPTCHA", () => {
  async function csp(path: string, env: Record<string, string>) {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    vi.resetModules();
    const { middleware } = await import("./middleware");
    const res = await middleware(new NextRequest(`http://127.0.0.1:4365${path}`));
    return res?.headers.get("content-security-policy") ?? null;
  }
  const ON = { CAPTCHA_PROVIDER: "turnstile", CAPTCHA_SITE_KEY: "sito", CAPTCHA_SECRET_KEY: "segreta" };

  it("acceso: la sola pagina /registrati ammette il provider", async () => {
    const value = await csp("/registrati", ON);
    expect(value).toContain("script-src 'self' 'unsafe-inline'");
    for (const d of ["script-src", "frame-src", "connect-src"]) {
      expect(value!.split("; ").find((x) => x.startsWith(d))).toContain("https://challenges.cloudflare.com");
    }
  });

  it.each(["/login", "/", "/registrati/conferma/tok", "/dashboard", "/api/v1/clients"])("acceso: %s non cambia", async (path) => {
    expect(await csp(path, ON)).toBeNull();
  });

  it.each([
    ["senza provider", { CAPTCHA_PROVIDER: "", CAPTCHA_SITE_KEY: "sito", CAPTCHA_SECRET_KEY: "segreta" }],
    ["senza chiave segreta", { CAPTCHA_PROVIDER: "turnstile", CAPTCHA_SITE_KEY: "sito", CAPTCHA_SECRET_KEY: "" }],
  ])("spento (%s): /registrati non cambia", async (_n, env) => {
    expect(await csp("/registrati", env)).toBeNull();
  });
});

describe("middleware: CSP dell'importazione (origine S3 a runtime)", () => {
  async function csp(path: string) {
    vi.stubEnv("S3_ENDPOINT", "https://s3.example.test");
    vi.resetModules();
    const { middleware } = await import("./middleware");
    const res = await middleware(new NextRequest(`http://127.0.0.1:4365${path}`));
    return res?.headers.get("content-security-policy") ?? null;
  }

  it("/dashboard/impostazioni ammette l'origine S3 in connect-src", async () => {
    const value = await csp("/dashboard/impostazioni");
    expect(value!.split("; ").find((x) => x.startsWith("connect-src"))).toContain("https://s3.example.test");
  });

  it.each(["/dashboard", "/dashboard/clienti", "/login", "/api/v1/import"])("%s non cambia", async (path) => {
    expect(await csp(path)).toBeNull();
  });
});
