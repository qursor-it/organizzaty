import { describe, expect, it } from "vitest";
import { formatEur, formatEurCompact, formatEurShort } from "@/lib/format";

/** Fra simbolo e cifre c'è uno spazio unificatore: qui si legge meglio normale. */
const leggibile = (s: string) => s.replace(/\u00a0/g, " ");

describe("formatEur", () => {
  it("simbolo davanti, separatore delle migliaia e due decimali", () => {
    expect(leggibile(formatEur(17700.5))).toBe("€ 17.700,50");
  });
});

describe("formatEurCompact", () => {
  it("arrotonda all'euro e mantiene il separatore delle migliaia", () => {
    expect(leggibile(formatEurCompact(8320.49))).toBe("€ 8.320");
  });

  it("separa le migliaia già a quattro cifre (coerenza server/client)", () => {
    expect(leggibile(formatEurCompact(1000))).toBe("€ 1.000");
  });
});

describe("formatEurShort", () => {
  it.each([
    [17700, "€ 17,7k"],
    [1000, "€ 1k"],
    [2_400_000, "€ 2,4M"],
    [850, "€ 850"],
    [0, "€ 0"],
    [-1500, "-€ 1,5k"],
  ])("abbrevia %d in %s", (valore, atteso) => {
    expect(leggibile(formatEurShort(valore))).toBe(atteso);
  });
});
