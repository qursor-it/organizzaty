import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { config, middleware } from "./middleware";
import { signSupportCookie } from "./modules/support/support.cookie";
import { SUPPORT_COOKIE, SUPPORT_EXIT_PATH } from "./modules/support/support.constants";

/**
 * Sola lettura della sessione di supporto, livello (c): con il cookie, ogni richiesta che non
 * legge torna 403. L'elenco delle rotte con un gestore che scrive si ricava dall'albero
 * `src/app/api`: una rotta nuova entra nel test da sola.
 */

const API_ROOT = join(__dirname, "app", "api");
const MUTATING = /export\s+(?:async\s+)?(?:function|const)\s+(POST|PUT|PATCH|DELETE)\b/g;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

/** `src/app/api/v1/x/[id]/route.ts` diventa `/api/v1/x/abc`; i gruppi `(nome)` non sono nel percorso. */
function pathOf(file: string): string {
  const segments = relative(join(__dirname, "app"), file)
    .split(sep)
    .slice(0, -1)
    .filter((s) => !/^\(.*\)$/.test(s))
    .map((s) => (s.startsWith("[") ? "abc" : s));
  return "/" + segments.join("/");
}

const mutatingRoutes: [path: string, method: string][] = routeFiles(API_ROOT).flatMap((file) => {
  const source = readFileSync(file, "utf8");
  const methods = [...new Set([...source.matchAll(MUTATING)].map((m) => m[1]))];
  return methods.map((method) => [pathOf(file), method] as [string, string]);
});

const SECRET = "secret-middleware-test";
beforeAll(() => {
  process.env.AUTH_SECRET = SECRET;
});

const payload = { adminId: "a", organizationId: "o", grantId: "g", sid: "s" };
const liveCookie = () => signSupportCookie({ ...payload, exp: Date.now() + 3_600_000 }, SECRET);

async function call(
  path: string,
  method: string,
  cookie: boolean | string,
  headers: Record<string, string> = {},
) {
  const value = cookie === true ? liveCookie() : cookie;
  return middleware(
    new NextRequest(`http://127.0.0.1:3000${path}`, {
      method,
      headers: { ...(value ? { cookie: `${SUPPORT_COOKIE}=${value}` } : {}), ...headers },
    }),
  );
}

describe("middleware: la sessione di supporto non scrive (livello c)", () => {
  it("l'albero delle rotte ha scritture da provare", () => {
    expect(mutatingRoutes.length).toBeGreaterThan(50);
  });

  const withoutExit = mutatingRoutes.filter(([path]) => path !== SUPPORT_EXIT_PATH);

  it.each(withoutExit)("%s %s con il cookie risponde 403", async (path, method) => {
    const res = await call(path, method, true);
    expect(res?.status).toBe(403);
  });

  it("senza il cookie le stesse richieste passano (nessuna modifica per gli altri)", async () => {
    for (const [path, method] of withoutExit) {
      if (path.startsWith("/api/auth/") || path.startsWith("/s/")) continue;
      expect((await call(path, method, false))?.status).toBeUndefined();
    }
  });

  it("una server action (POST su una pagina) con il cookie risponde 403", async () => {
    expect((await call("/dashboard/clienti", "POST", true, { "next-action": "abc123" }))?.status).toBe(403);
    expect((await call("/dashboard/impostazioni", "POST", true))?.status).toBe(403);
  });

  it("una server action riceve il testo con content-type text/plain esatto, le API il JSON", async () => {
    const action = await call("/dashboard/task", "POST", true, { "next-action": "abc123" });
    expect(action?.status).toBe(403);
    expect(action?.headers.get("content-type")).toBe("text/plain");
    expect(await action?.text()).toBe("Sei in modalità supporto: sola lettura");
    const api = await call("/api/v1/tasks", "POST", true);
    expect(api?.status).toBe(403);
    expect(api?.headers.get("content-type")).toContain("application/json");
    expect((await api?.json()).error.message).toBe("Sei in modalità supporto: sola lettura");
  });

  it("GET e HEAD passano, anche con il cookie", async () => {
    expect((await call("/dashboard/clienti", "GET", true))?.status).toBeUndefined();
    expect((await call("/api/v1/clients", "HEAD", true))?.status).toBeUndefined();
  });

  it("solo l'uscita e' ammessa", async () => {
    expect((await call(SUPPORT_EXIT_PATH, "POST", true))?.status).toBeUndefined();
    expect((await call(`${SUPPORT_EXIT_PATH}/altro`, "POST", true))?.status).toBe(403);
  });
});

describe("middleware: un cookie che non regge piu' non blocca e si cancella", () => {
  const expired = () => signSupportCookie({ ...payload, exp: Date.now() - 1000 }, SECRET);
  const wrongSignature = () => `${liveCookie().split(".")[0]}.${"A".repeat(43)}`;
  const otherSecret = () => signSupportCookie({ ...payload, exp: Date.now() + 3_600_000 }, "altro-segreto");

  it.each([
    ["scaduto", expired],
    ["con la firma sbagliata", wrongSignature],
    ["firmato con un altro segreto", otherSecret],
    ["non decodificabile", () => "spazzatura"],
  ])("cookie %s: login, secondo passo e azioni del pannello passano e il cookie e' cancellato", async (_n, make) => {
    for (const path of ["/login/codice", "/piattaforma/aziende/x", "/dashboard/clienti", "/api/auth/callback/credentials"]) {
      const res = await call(path, "POST", make());
      expect(res?.status, path).toBe(200);
      expect(res?.cookies.get(SUPPORT_COOKIE)?.value ?? "", path).toBe("");
      expect(res?.headers.get("set-cookie") ?? "", path).toContain(`${SUPPORT_COOKIE}=;`);
    }
  });

  it("un cookie valido non viene cancellato in lettura", async () => {
    const res = await call("/dashboard/clienti", "GET", true);
    expect(res).toBeUndefined();
  });
});

describe("middleware: il matcher reale copre quello che deve", () => {
  const matches = (url: string, headers: Record<string, string> = {}) =>
    unstable_doesMiddlewareMatch({ config, url, headers });

  it.each([
    "/api/v1/clients",
    "/dashboard/clienti",
    "/dashboard/impostazioni",
    "/piattaforma/aziende/abc",
    "/api/auth/signout",
    "/api/support/exit",
    "/login",
  ])("%s passa dal middleware", (url) => {
    expect(matches(url)).toBe(true);
  });

  it("una server action (POST con next-action su una pagina) passa dal middleware", () => {
    expect(matches("/dashboard/clienti", { "next-action": "abc123" })).toBe(true);
  });

  it.each(["/_next/static/chunks/x.js", "/_next/image", "/favicon.ico"])("%s non passa", (url) => {
    expect(matches(url)).toBe(false);
  });
});

describe("middleware e server: stesso esito sui cookie alterati", () => {
  it("ogni carattere della firma, padding e caratteri non base64url: edge e server concordano", async () => {
    const { verifySupportCookie } = await import("./modules/support/support.cookie");
    const { isSupportCookieLive } = await import("./modules/support/support.cookie-edge");
    const base = liveCookie();
    const [data, sig] = base.split(".");
    const variants = new Set<string>([base, `${data}.${sig}=`, `${data}.${sig}==`, `${data}.${sig.replace(/-/g, "+").replace(/_/g, "/")}`, `${data}.`, `.${sig}`, `${data}.${sig}.x`, `${data}x.${sig}`, ""]);
    for (let i = 0; i < sig.length; i++) {
      for (const ch of ["A", "B", "Q", "g", "-", "_", "+", "/", "=", "!"]) {
        variants.add(`${data}.${sig.slice(0, i)}${ch}${sig.slice(i + 1)}`);
      }
    }
    for (const v of variants) {
      const server = verifySupportCookie(v, SECRET) !== null;
      expect(await isSupportCookieLive(v, SECRET), v).toBe(server);
    }
  });

  it("la firma sbagliata e' sempre sbagliata (deterministico)", async () => {
    const { isSupportCookieLive } = await import("./modules/support/support.cookie-edge");
    const [data] = liveCookie().split(".");
    expect(await isSupportCookieLive(`${data}.${"A".repeat(43)}`, SECRET)).toBe(false);
    expect(await isSupportCookieLive(liveCookie(), SECRET)).toBe(true);
    expect(await isSupportCookieLive(liveCookie(), "altro")).toBe(false);
  });
});
