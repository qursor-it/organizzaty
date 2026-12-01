import { describe, expect, it } from "vitest";
// Il matcher compilato di Next non ha dichiarazioni di tipo.
// @ts-expect-error TS7016
import { pathToRegexp } from "next/dist/compiled/path-to-regexp";
import nextConfig from "../next.config";

describe("intestazioni delle pagine con un token nell'indirizzo", () => {
  it.each(["/reimposta-password/:path*", "/invito/:path*", "/registrati/conferma/:token*", "/s/:path*"])(
    "%s: Referrer-Policy no-referrer e Cache-Control no-store, dopo la regola generale",
    async (source) => {
      const rules = await nextConfig.headers!();
      const index = rules.findIndex((r) => r.source === source);
      expect(index).toBeGreaterThan(-1);
      expect(rules[index]!.headers).toEqual(
        expect.arrayContaining([
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ]),
      );
      // Una regola successiva a quella globale: a parita' di chiave vince l'ultima.
      const global = rules.findIndex((r) =>
        r.headers.some((h) => h.key === "Referrer-Policy" && h.value !== "no-referrer"),
      );
      expect(index).toBeGreaterThan(global);
    },
  );

  it.each([
    ["/registrati/conferma/:token*", "/registrati/conferma/abc"],
    ["/invito/:path*", "/invito/abc"],
    ["/reimposta-password/:path*", "/reimposta-password/abc"],
    ["/s/:path*", "/s/abc"],
    ["/s/:path*", "/s/abc/download/att1"],
  ])("%s riconosce davvero %s (il matcher di Next)", (source, path) => {
    expect((pathToRegexp as (s: string) => RegExp)(source).test(path)).toBe(true);
  });

  it.each(["/", "/login", "/dashboard/clienti", "/api/v1/attachments/a1/download", "/s/abc/download/att1"])(
    "%s non è indicizzabile (regola globale X-Robots-Tag)",
    async (path) => {
      const rules = await nextConfig.headers!();
      const matching = rules.filter((r) => (pathToRegexp as (s: string) => RegExp)(r.source).test(path));
      const robots = matching.flatMap((r) => r.headers).filter((h) => h.key === "X-Robots-Tag");
      // Nessuna regola che lo riscrive con un valore diverso.
      expect(robots.length).toBeGreaterThan(0);
      expect(new Set(robots.map((h) => h.value))).toEqual(new Set(["noindex, nofollow, noarchive"]));
    },
  );
});
