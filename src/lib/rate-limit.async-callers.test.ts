import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `rateLimit` e `rateLimitReset` (e i wrapper che li chiamano) sono asincrone. Una
 * chiamata senza `await` darebbe una `Promise`, sempre truthy: il limite verrebbe
 * ignorato SENZA errori. Questo test legge i sorgenti e fallisce se una chiamata
 * non e' preceduta da `await` o `return`.
 */
const NAMES = ["rateLimit", "rateLimitReset", "consumeImportRateLimit", "consumeQuoteVersionRateLimit"];
const CALL = new RegExp(String.raw`(?<![\w.])(${NAMES.join("|")})\(`, "g");

/** Le chiamate senza `await` o `return` davanti, come `riga: testo`. Salta dichiarazioni e commenti. */
export function unawaitedCalls(source: string): string[] {
  const found: string[] = [];
  source.split("\n").forEach((line, i) => {
    const text = line.trim();
    if (text.startsWith("*") || text.startsWith("//") || text.startsWith("/*")) return;
    for (const m of line.matchAll(CALL)) {
      const before = line.slice(0, m.index).trimEnd();
      if (/\b(await|return)$/.test(before)) continue;
      if (/\bfunction(\s+\*?)?$/.test(before) || /\bfunction\s+$/.test(line.slice(0, m.index))) continue;
      // Multi-riga: `return\n  rateLimit(` o `await\n`: guarda la riga prima.
      if (before === "") {
        const prev = source.split("\n")[i - 1]?.trimEnd() ?? "";
        if (/\b(await|return)$/.test(prev)) continue;
      }
      found.push(`${i + 1}: ${text}`);
    }
  });
  return found;
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("chiamanti del rate limit asincrono", () => {
  it("il rilevatore vede le chiamate senza await", () => {
    expect(unawaitedCalls("const l = rateLimit(k, 1, 2);")).toHaveLength(1);
    expect(unawaitedCalls("if (!consumeImportRateLimit(id).ok) {}")).toHaveLength(1);
    expect(unawaitedCalls("rateLimitReset(k);")).toHaveLength(1);
    expect(unawaitedCalls("const l = await rateLimit(k, 1, 2);")).toHaveLength(0);
    expect(unawaitedCalls("return rateLimit(k, 1, 2);")).toHaveLength(0);
    expect(unawaitedCalls("export async function consumeImportRateLimit(a: string) {")).toHaveLength(0);
    expect(unawaitedCalls(" * chiama rateLimit(k) ...")).toHaveLength(0);
  });

  it("ogni chiamata nei sorgenti ha await o return", () => {
    const root = join(process.cwd(), "src");
    const bad = sources(root)
      .filter((f) => relative(root, f).split(sep).join("/") !== "lib/rate-limit.ts")
      .flatMap((f) => unawaitedCalls(readFileSync(f, "utf8")).map((c) => `${relative(root, f)}:${c}`));
    expect(bad, "rateLimit senza await: la Promise e' sempre truthy e il limite sparisce").toEqual([]);
  });
});
