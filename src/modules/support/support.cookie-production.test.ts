import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * In produzione il cookie si chiama `__Host-hub_support` e il browser ignora ogni Set-Cookie
 * `__Host-` senza `Secure`, cancellazioni comprese: ingresso e cancellazione (dal server e dal
 * middleware) devono portare gli stessi attributi.
 */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.doUnmock("next/headers");
});

const SECRET = "segreto-produzione";

describe("cookie di supporto in produzione", () => {
  it("la cancellazione dal middleware ha nome __Host-, Secure, Path=/, Max-Age=0 e niente Domain", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", SECRET);
    vi.resetModules();
    const { middleware } = await import("@/middleware");
    const res = await middleware(
      new NextRequest("http://127.0.0.1:3000/login/codice", { method: "POST", headers: { cookie: "__Host-hub_support=spazzatura" } }),
    );
    const setCookie = res?.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("__Host-hub_support=;");
    expect(setCookie).toMatch(/Secure/i);
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toMatch(/Max-Age=0/i);
    expect(setCookie).not.toMatch(/Domain/i);
  });

  it("la cancellazione dal server usa gli stessi attributi, e l'ingresso quelli del set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const set = vi.fn();
    vi.resetModules();
    vi.doMock("next/headers", () => ({ cookies: async () => ({ set }) }));
    const { clearSupportCookie } = await import("./support.cookie-store");
    const { supportCookieSet } = await import("./support.constants");
    await clearSupportCookie();
    expect(set).toHaveBeenCalledWith({
      name: "__Host-hub_support",
      value: "",
      maxAge: 0,
      httpOnly: true,
      sameSite: "strict",
      secure: true,
      path: "/",
    });
    const { name, httpOnly, sameSite, secure, path } = supportCookieSet("v", 100);
    expect({ name, httpOnly, sameSite, secure, path }).toEqual({
      name: "__Host-hub_support",
      httpOnly: true,
      sameSite: "strict",
      secure: true,
      path: "/",
    });
  });

  it("fuori dalla produzione il nome non ha prefisso e non e' Secure", async () => {
    const { supportCookieDeletion } = await import("./support.constants");
    expect(supportCookieDeletion(false)).toMatchObject({ name: "hub_support", secure: false });
  });
});
