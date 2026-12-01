import { describe, expect, it } from "vitest";
import { kindOfCode } from "./totp.schema";

describe("kindOfCode", () => {
  it("sei cifre sono dell'app, anche con lo spazio a meta' che molte app mettono", () => {
    expect(kindOfCode("123456")).toBe("totp");
    expect(kindOfCode(" 123 456 ")).toBe("totp");
  });
  it("tutto il resto e' un codice di recupero", () => {
    expect(kindOfCode("ABCDE-FGHIJ")).toBe("recovery");
    expect(kindOfCode("abcde fghij")).toBe("recovery");
    expect(kindOfCode("12345")).toBe("recovery");
    expect(kindOfCode("")).toBe("recovery");
  });
});
