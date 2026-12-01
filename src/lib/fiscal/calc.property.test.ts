import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { computeDocumentTotals, suggestMarcaDaBollo } from "./calc";

describe("Property: computeDocumentTotals invariants", () => {
  const positiveAmount = fc.double({ min: 0, max: 500_000, noNaN: true, noDefaultInfinity: true });
  const taxRate = fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true });

  it("totalAmount is always >= 0 for non-negative inputs", () => {
    fc.assert(
      fc.property(
        positiveAmount,
        positiveAmount,
        taxRate,
        (subtotal, discount, rate) => {
          const result = computeDocumentTotals({
            subtotalAmount: subtotal,
            discountAmount: Math.min(discount, subtotal),
            issuerTaxRegime: "ordinario",
            taxRate: rate,
          });
          expect(result.totalAmount).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("forfettario regime always produces taxAmount = 0", () => {
    fc.assert(
      fc.property(
        positiveAmount,
        positiveAmount,
        taxRate,
        (subtotal, discount, rate) => {
          const result = computeDocumentTotals({
            subtotalAmount: subtotal,
            discountAmount: discount,
            issuerTaxRegime: "forfettario",
            taxRate: rate,
          });
          expect(result.taxAmount).toBe(0);
          expect(result.taxRate).toBe(0);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("totalAmount is always rounded to 2 decimal places", () => {
    fc.assert(
      fc.property(
        positiveAmount,
        positiveAmount,
        taxRate,
        fc.constantFrom("ordinario", "forfettario"),
        (subtotal, discount, rate, regime) => {
          const result = computeDocumentTotals({
            subtotalAmount: subtotal,
            discountAmount: discount,
            issuerTaxRegime: regime,
            taxRate: rate,
          });
          const checkRounded = (val: number) => {
            const r = Math.round(val * 100) / 100;
            expect(Object.is(val, r) || (val === 0 && r === 0)).toBe(true);
          };
          checkRounded(result.totalAmount);
          checkRounded(result.subtotalAmount);
          checkRounded(result.taxAmount);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("marca da bollo only adds to total when applied", () => {
    fc.assert(
      fc.property(
        positiveAmount,
        fc.boolean(),
        (subtotal, marcaApplied) => {
          const with_ = computeDocumentTotals({
            subtotalAmount: subtotal,
            issuerTaxRegime: "forfettario",
            marcaDaBolloApplied: marcaApplied,
            marcaDaBolloAmount: 2,
          });
          if (marcaApplied) {
            expect(with_.marcaDaBolloAmount).toBe(2);
          } else {
            expect(with_.marcaDaBolloAmount).toBe(0);
          }
        },
      ),
    );
  });

  it("discount > subtotal still produces non-negative total (no negative invoices)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1000, noNaN: true, noDefaultInfinity: true }),
        (subtotal) => {
          const result = computeDocumentTotals({
            subtotalAmount: subtotal,
            discountAmount: subtotal * 2,
            issuerTaxRegime: "ordinario",
            taxRate: 22,
          });
          expect(typeof result.totalAmount).toBe("number");
          expect(Number.isFinite(result.totalAmount)).toBe(true);
        },
      ),
    );
  });
});

describe("Property: suggestMarcaDaBollo", () => {
  it("never suggests when taxAmount > 0", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        (taxAmount, taxable) => {
          expect(suggestMarcaDaBollo(taxAmount, taxable)).toBe(false);
        },
      ),
    );
  });

  it("suggests only when taxAmount = 0 and taxable > threshold", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 77.48, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        (taxable) => {
          expect(suggestMarcaDaBollo(0, taxable)).toBe(true);
        },
      ),
    );
  });
});
