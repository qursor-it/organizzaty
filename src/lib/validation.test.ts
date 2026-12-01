import { describe, it, expect } from "vitest";
import { TaskType } from "@/generated/prisma/client";
import {
  clearableDateSchema,
  clearableEnum,
  clearableString,
  currencySchema,
  moneyAmountSchema,
  optionalDateSchema,
  optionalString,
  paginationSchema,
  positiveAmountSchema,
} from "@/lib/validation";

describe("validation helpers", () => {
  it("currency: default EUR e uppercase", () => {
    expect(currencySchema.parse(undefined)).toBe("EUR");
    expect(currencySchema.parse("eur")).toBe("EUR");
    expect(() => currencySchema.parse("EURO")).toThrow();
  });

  it("moneyAmount: non negativo, max 2 decimali", () => {
    expect(moneyAmountSchema.parse(12.34)).toBe(12.34);
    expect(() => moneyAmountSchema.parse(-1)).toThrow();
    expect(() => moneyAmountSchema.parse(1.234)).toThrow();
  });

  it("positiveAmount: rifiuta zero", () => {
    expect(positiveAmountSchema.parse(0.01)).toBe(0.01);
    expect(() => positiveAmountSchema.parse(0)).toThrow();
  });

  it("pagination: default e coercizione", () => {
    expect(paginationSchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(paginationSchema.parse({ page: "2", pageSize: "50" })).toEqual({
      page: 2,
      pageSize: 50,
    });
    expect(() => paginationSchema.parse({ pageSize: 1000 })).toThrow();
  });
});

/**
 * La distinzione "" → undefined (non toccare) vs "" → null (azzera) è il
 * contratto degli update parziali (Prisma ignora le chiavi undefined):
 * questi test la bloccano per gli helper condivisi tra i moduli.
 */
describe("campi opzionali vs azzerabili", () => {
  // undefined = "campo non inviato dal form": deve sempre restare undefined
  // (non toccare), tranne per clearableString che lo mappa esplicitamente
  // solo da "" (vedi sotto) — undefined stesso non viene mai normalizzato a
  // null, altrimenti un update parziale azzererebbe campi mai toccati.
  it("undefined e null nei tre helper: non toccare vs azzerare", () => {
    const casi = [
      ["optionalString: undefined resta undefined (non tocca)", () => optionalString().parse(undefined), undefined],
      ["clearableString: undefined resta undefined (non tocca, a differenza di «»)", () => clearableString().parse(undefined), undefined],
      ["clearableString: null → null (azzera)", () => clearableString().parse(null), null],
      ["optionalDateSchema: null → undefined (non tocca)", () => optionalDateSchema.parse(null), undefined],
    ] as const;
    for (const [label, run, expected] of casi) {
      expect(run(), label).toBe(expected);
    }
  });

  it("optionalString: stringa vuota o solo spazi = non toccare (undefined); il valore viene trimmato", () => {
    expect(optionalString().parse("")).toBeUndefined();
    expect(optionalString().parse("  ")).toBeUndefined();
    expect(optionalString().parse(" ciao ")).toBe("ciao");
  });

  it("clearableString: stringa vuota o solo spazi = azzera (null); il valore viene trimmato", () => {
    expect(clearableString().parse("")).toBeNull();
    expect(clearableString().parse("  ")).toBeNull();
    expect(clearableString().parse(" x ")).toBe("x");
  });

  it("limite di lunghezza parametrico", () => {
    expect(() => optionalString(3).parse("abcd")).toThrow();
    expect(() => clearableString(3).parse("abcd")).toThrow();
  });

  it("optionalDateSchema: stringa vuota = non toccare; una data valida viene parsata", () => {
    expect(optionalDateSchema.parse("")).toBeUndefined();
    expect(optionalDateSchema.parse("2026-07-01")).toEqual(
      new Date("2026-07-01T00:00:00.000Z"),
    );
  });

  it("clearableDateSchema: vuoto/null = azzera", () => {
    expect(clearableDateSchema.parse("")).toBeNull();
    expect(clearableDateSchema.parse(null)).toBeNull();
    expect(clearableDateSchema.parse(undefined)).toBeUndefined();
    expect(clearableDateSchema.parse("2026-07-01")).toEqual(
      new Date("2026-07-01T00:00:00.000Z"),
    );
  });

  it("clearableEnum: stringa vuota = azzera (null); valore valido passa; non valido rifiutato", () => {
    expect(clearableEnum(TaskType).parse("")).toBeNull();
    expect(clearableEnum(TaskType).parse(undefined)).toBeUndefined();
    expect(clearableEnum(TaskType).parse("bug")).toBe("bug");
    expect(() => clearableEnum(TaskType).parse("nope")).toThrow();
  });
});
