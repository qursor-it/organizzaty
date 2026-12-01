import { describe, expect, it } from "vitest";
import {
  formatInvoiceNumber,
  invoiceYear,
  invoiceYearStart,
  numberingScopeFor,
  ORGANIZATION_NUMBERING_SCOPE,
} from "./invoice.numbering";

describe("formatInvoiceNumber", () => {
  it("prefisso, anno e sequenza a 3 cifre", () => {
    expect(formatInvoiceNumber({ prefix: "MR", year: 2025, sequence: 7 })).toBe("MR-2025-007");
  });

  it("prefisso mancante o vuoto vale FT", () => {
    expect(formatInvoiceNumber({ prefix: null, year: 2026, sequence: 1 })).toBe("FT-2026-001");
    expect(formatInvoiceNumber({ prefix: "  ", year: 2026, sequence: 1 })).toBe("FT-2026-001");
  });

  it("oltre il 999 la sequenza non si tronca", () => {
    expect(formatInvoiceNumber({ prefix: "FT", year: 2026, sequence: 1000 })).toBe("FT-2026-1000");
  });
});

describe("ambito e anno", () => {
  it("professionista: l'ambito è l'emittente; azienda: la costante", () => {
    expect(numberingScopeFor("professionista", "u1")).toBe("u1");
    expect(numberingScopeFor("azienda", "u1")).toBe(ORGANIZATION_NUMBERING_SCOPE);
  });

  it("l'anno di numerazione è quello solare e l'inizio dell'anno è il primo gennaio", () => {
    expect(invoiceYear(new Date(2026, 5, 15))).toBe(2026);
    expect(invoiceYearStart(2026)).toEqual(new Date(2026, 0, 1));
  });
});
