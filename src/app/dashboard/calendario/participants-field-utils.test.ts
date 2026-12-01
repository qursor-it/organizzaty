import { describe, expect, it } from "vitest";
import { isValidEmail, shortName, truncateEmail } from "./participants-field-utils";

describe("isValidEmail", () => {
  it.each([
    ["mario@cliente.it", true],
    ["mario.rossi@sub.cliente.it", true],
    ["  mario@cliente.it  ", true], // spazi ai bordi: si valuta il testo trimmato
    ["mario@cliente", false], // niente dominio con punto
    ["mario@", false],
    ["@cliente.it", false],
    ["mario cliente.it", false], // niente @
    ["", false],
    ["   ", false],
  ])("%s -> %s", (value, expected) => {
    expect(isValidEmail(value)).toBe(expected);
  });
});

describe("truncateEmail", () => {
  it("lascia intatta un'email che sta nel limite", () => {
    expect(truncateEmail("mario@cliente.it", 24)).toBe("mario@cliente.it");
  });

  it("tronca con ellissi un'email più lunga del limite", () => {
    const result = truncateEmail("mario.rossi.lunghissimo@azienda-example.it", 24);
    expect(result).toBe("mario.rossi.lunghissimo…");
    expect(result.length).toBe(24);
  });

  it("usa 24 come limite di default", () => {
    const long = "a".repeat(30) + "@x.it";
    expect(truncateEmail(long)).toBe(truncateEmail(long, 24));
  });
});

describe("shortName", () => {
  it("prende solo la prima parola del nome", () => {
    expect(shortName("Marco Bianchi")).toBe("Marco");
  });

  it("regge un nome di una sola parola e spazi ai bordi", () => {
    expect(shortName("  Giulia  ")).toBe("Giulia");
  });
});
