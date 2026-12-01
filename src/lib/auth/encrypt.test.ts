import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomBytes } from "node:crypto";
import { encrypt, decrypt } from "./encrypt";

const TEST_KEY = randomBytes(32).toString("base64");

beforeAll(() => {
  process.env.EMAIL_ENCRYPTION_KEY = TEST_KEY;
});

afterAll(() => {
  delete process.env.EMAIL_ENCRYPTION_KEY;
});

describe("encrypt / decrypt", () => {
  it("round-trip: cifra e decifra il testo originale", () => {
    const plaintext = "password-segreta-123!";
    const ciphertext = encrypt(plaintext);
    expect(ciphertext).not.toBe(plaintext);
    expect(ciphertext).toContain(".");
    expect(decrypt(ciphertext)).toBe(plaintext);
  });

  it("produce output diversi per lo stesso input (IV random)", () => {
    const plaintext = "stessa-password";
    const a = encrypt(plaintext);
    const b = encrypt(plaintext);
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe(plaintext);
    expect(decrypt(b)).toBe(plaintext);
  });

  it("lancia su input malformato", () => {
    expect(() => decrypt("invalid")).toThrow();
    expect(() => decrypt("a.b")).toThrow();
  });

  it("gestisce stringhe vuote", () => {
    const ciphertext = encrypt("");
    expect(decrypt(ciphertext)).toBe("");
  });

  it("gestisce caratteri unicode", () => {
    const plaintext = "password con àccènti e emoji 🔒";
    expect(decrypt(encrypt(plaintext))).toBe(plaintext);
  });
});
