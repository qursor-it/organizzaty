import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * La CSP e' del documento, non della rotta: con il CAPTCHA acceso solo la risposta di `/registrati` ammette
 * Turnstile. Una navigazione lato client (`next/link`, `router.push`) da un'altra pagina tiene la CSP della
 * pagina di partenza e il widget verrebbe bloccato. Ogni collegamento verso `/registrati` e' quindi un `<a>`
 * normale, che carica il documento da capo.
 */
const REGISTRATION_PAGE_DIR = join(process.cwd(), "src", "app", "registrati");

/**
 * Esclusi solo i file della pagina `/registrati` stessa (i file direttamente nella sua cartella): le sottocartelle,
 * come `/registrati/conferma`, sono controllate come ogni altra pagina.
 */
function sources(dir: string, includePageFiles = false): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sources(path, includePageFiles));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && (includePageFiles || dir !== REGISTRATION_PAGE_DIR)) {
      out.push(path);
    }
  }
  return out;
}

describe("collegamenti verso /registrati", () => {
  const files = [
    ...sources(join(process.cwd(), "src", "app")),
    ...sources(join(process.cwd(), "src", "components")),
  ];

  it("scansiona anche i componenti e la pagina di conferma, ma non i file di /registrati", () => {
    const rel = files.map((f) => f.slice(process.cwd().length + 1).replaceAll("\\", "/"));
    expect(rel.some((f) => f.startsWith("src/components/"))).toBe(true);
    expect(rel).toContain("src/app/registrati/conferma/[token]/form.tsx");
    expect(rel).not.toContain("src/app/registrati/form.tsx");
    expect(rel).not.toContain("src/app/registrati/page.tsx");
  });

  it("nessun <Link> di next/link porta a /registrati (stringa o oggetto con pathname)", () => {
    const offenders = files.filter((f) => {
      const text = readFileSync(f, "utf8");
      return (
        /<Link\b[^>]*?href=\{?\s*["'`]\/registrati/.test(text) ||
        /<Link\b[^>]*?href=\{\{[^}]*?pathname:\s*["'`]\/registrati/.test(text)
      );
    });
    expect(offenders).toEqual([]);
  });

  /**
   * La stringa esatta "/registrati" (non /registrati/conferma) compare solo in questi file: una costante come
   * SIGNUP_URL usata poi con <Link> non passerebbe dai controlli sopra, ma per scriverla qui andrebbe aggiunta
   * all'elenco e quindi rivista.
   */
  const EXACT_PATH_ALLOWLIST = [
    "src/app/login/login-form.tsx", // <a> normale
    "src/app/registrati/conferma/[token]/page.tsx", // destinazione di dropDeadSupportCookie
    "src/lib/csp.ts", // commento sulla CSP del CAPTCHA
    "src/middleware.ts", // rotta per funzione e CSP del CAPTCHA
  ];

  it('la stringa "/registrati" esatta compare solo nei file dell\'elenco', () => {
    const all = ["app", "components", "hooks", "lib"].flatMap((d) => sources(join(process.cwd(), "src", d), true));
    all.push(join(process.cwd(), "src", "middleware.ts"));
    const offenders = all
      .filter((f) => /["'`]\/registrati(?=["'`?#])/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(process.cwd().length + 1).replaceAll("\\", "/"))
      .filter((f) => !f.startsWith("src/app/registrati/") || /^src\/app\/registrati\/conferma\//.test(f))
      .filter((f) => !EXACT_PATH_ALLOWLIST.includes(f));
    expect(offenders).toEqual([]);
  });

  it("nessuna navigazione lato client (router.push/replace, redirect) verso /registrati fuori dalla sua pagina", () => {
    const offenders = files.filter((f) => /(?:push|replace|redirect|permanentRedirect)\(\s*["'`]\/registrati/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("il login usa un <a> normale", () => {
    const login = readFileSync(join(process.cwd(), "src", "app", "login", "login-form.tsx"), "utf8");
    expect(login).toMatch(/<a\s+href="\/registrati"/);
  });
});
