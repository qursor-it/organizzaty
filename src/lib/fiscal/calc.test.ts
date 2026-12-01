import { describe, it, expect } from "vitest";
import {
  computeDocumentTotals,
  resolveTaxRate,
  suggestMarcaDaBollo,
} from "./calc";

describe("resolveTaxRate", () => {
  it("ordinario senza aliquota richiesta → default delle impostazioni", () => {
    expect(resolveTaxRate({ forfettario: false, settingsDefault: 22 })).toBe(22);
  });

  it("ordinario con aliquota richiesta → vince quella richiesta", () => {
    expect(
      resolveTaxRate({ forfettario: false, requested: 10, settingsDefault: 22 }),
    ).toBe(10);
  });

  it("aliquota richiesta 0 non viene scambiata per 'assente'", () => {
    expect(
      resolveTaxRate({ forfettario: false, requested: 0, settingsDefault: 22 }),
    ).toBe(0);
  });

  it("forfettario → sempre 0, anche con aliquota richiesta", () => {
    expect(resolveTaxRate({ forfettario: true, settingsDefault: 22 })).toBe(0);
    expect(
      resolveTaxRate({ forfettario: true, requested: 22, settingsDefault: 22 }),
    ).toBe(0);
  });
});

describe("computeDocumentTotals — ordinario", () => {
  it("IVA calcolata su (imponibile + contributo)", () => {
    const r = computeDocumentTotals({
      subtotalAmount: 1000,
      issuerTaxRegime: "ordinario",
      contributoPrevidenzialeRate: 4,
      taxRate: 22,
    });
    expect(r.contributoPrevidenzialeAmount).toBe(40);
    expect(r.taxableBase).toBe(1040);
    expect(r.taxAmount).toBe(228.8); // 1040 * 22%
    expect(r.totalAmount).toBe(1268.8);
  });

  it("applica lo sconto documento prima del contributo", () => {
    const r = computeDocumentTotals({
      subtotalAmount: 1000,
      discountAmount: 100,
      issuerTaxRegime: "ordinario",
      taxRate: 22,
    });
    expect(r.taxableBeforeContribution).toBe(900);
    expect(r.taxAmount).toBe(198);
    expect(r.totalAmount).toBe(1098);
  });
});

describe("computeDocumentTotals — forfettario", () => {
  it("IVA sempre 0 anche con righe imponibili", () => {
    const r = computeDocumentTotals({
      subtotalAmount: 1000,
      issuerTaxRegime: "forfettario",
      contributoPrevidenzialeRate: 5,
      taxRate: 22, // ignorato
    });
    expect(r.taxRate).toBe(0);
    expect(r.taxAmount).toBe(0);
    expect(r.contributoPrevidenzialeAmount).toBe(50);
    expect(r.totalAmount).toBe(1050);
  });

  it("somma la marca da bollo solo se applicata", () => {
    const base = {
      subtotalAmount: 1000,
      issuerTaxRegime: "forfettario" as const,
    };
    expect(computeDocumentTotals(base).totalAmount).toBe(1000);
    expect(
      computeDocumentTotals({ ...base, marcaDaBolloApplied: true }).totalAmount,
    ).toBe(1002);
  });
});

describe("suggestMarcaDaBollo", () => {
  it("suggerita sopra soglia per documenti senza IVA", () => {
    expect(suggestMarcaDaBollo(0, 100)).toBe(true);
    expect(suggestMarcaDaBollo(0, 50)).toBe(false);
  });
  it("mai suggerita se c'è IVA", () => {
    expect(suggestMarcaDaBollo(22, 1000)).toBe(false);
  });
});
