import { describe, it, expect } from "vitest";
import { formatCount, formatMoney, percentOf, roundMoney, sumMoney } from "@/lib/money";

describe("money utils", () => {
  it("arrotonda a 2 decimali neutralizzando l'errore float", () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(2.674)).toBe(2.67);
  });

  it("somma una lista di importi arrotondando", () => {
    expect(sumMoney([0.1, 0.2, 0.3])).toBe(0.6);
    expect(sumMoney([])).toBe(0);
    expect(sumMoney([10.1, 5.05, 0.001])).toBe(15.15);
  });

  it("calcola una percentuale (es. IVA)", () => {
    expect(percentOf(100, 22)).toBe(22);
    expect(percentOf(99.9, 22)).toBe(21.98);
    expect(percentOf(50, 0)).toBe(0);
  });
});

/** Intl separa importo e simbolo con uno spazio unificatore: qui si legge meglio normale. */
const leggibile = (s: string) => s.replace(/\u00a0/g, " ");

describe("formatMoney — simbolo davanti, formato stabile fra server e browser", () => {
  it("mette il simbolo in testa, non in coda come vorrebbe l'italiano", () => {
    expect(leggibile(formatMoney(1234.56))).toBe("€ 1.234,56");
  });

  it("separa sempre le migliaia, anche a quattro cifre", () => {
    // Col default ("auto"/min2) l'italiano non separa sotto le cinque cifre e
    // Node e i browser non si comportano allo stesso modo: un totale
    // renderizzato dal server usciva diverso da quello reidratato dal client.
    expect(leggibile(formatMoney(9363))).toBe("€ 9.363,00");
    expect(leggibile(formatMoney(1000))).toBe("€ 1.000,00");
    expect(leggibile(formatMoney(123456.78))).toBe("€ 123.456,78");
  });

  it("sotto le mille resta senza separatore", () => {
    expect(leggibile(formatMoney(999.5))).toBe("€ 999,50");
    expect(leggibile(formatMoney(0))).toBe("€ 0,00");
  });

  it("il meno precede il simbolo", () => {
    expect(leggibile(formatMoney(-2500))).toBe("-€ 2.500,00");
  });

  it("sempre due decimali", () => {
    expect(leggibile(formatMoney(12))).toBe("€ 12,00");
    expect(leggibile(formatMoney(12.3))).toBe("€ 12,30");
  });

  it("il riordino vale per qualunque valuta, non solo per l'euro", () => {
    expect(leggibile(formatMoney(1234.56, "it-IT", { currency: "USD" }))).toBe("USD 1.234,56");
  });

  it("i decimali sono configurabili senza perdere il raggruppamento", () => {
    expect(
      leggibile(formatMoney(9363.49, "it-IT", { minFractionDigits: 0, maxFractionDigits: 0 })),
    ).toBe("€ 9.363");
  });
});

describe("formatCount", () => {
  it("separa le migliaia già da quattro cifre (coerenza server/client)", () => {
    // Con il raggruppamento "auto" italiano questo sarebbe "9363" da Node e
    // "9.363" dal browser: un errore di hydration su ogni conteggio.
    expect(formatCount(9363).replace(/\u00a0/g, " ")).toBe("9.363");
  });

  it("non aggiunge decimali a un intero", () => {
    expect(formatCount(7)).toBe("7");
  });

  it("gestisce lo zero e i milioni", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1234567)).toBe("1.234.567");
  });
});
