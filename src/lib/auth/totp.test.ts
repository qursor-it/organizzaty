import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decrypt, encrypt } from "./encrypt";
import {
  buildOtpAuthUri,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateSecret,
  hmacRecoveryCode,
  normalizeRecoveryCode,
  qrSvg,
  verifyCode,
} from "./totp";

// "12345678901234567890" in base32 (vettore RFC 6238, SHA-1)
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("verifyCode (RFC 6238)", () => {
  it("accetta i vettori dell'RFC", () => {
    expect(verifyCode(RFC_SECRET, "287082", -1, 59_000)).toEqual({ ok: true, step: 1 });
    expect(verifyCode(RFC_SECRET, "081804", -1, 1111111109_000)).toEqual({
      ok: true,
      step: 37037036,
    });
    expect(verifyCode(RFC_SECRET, "005924", -1, 1234567890_000)).toEqual({
      ok: true,
      step: 41152263,
    });
  });

  it("accetta +-1 passo e rifiuta +-2", () => {
    const t = 1234567890_000;
    expect(verifyCode(RFC_SECRET, "005924", -1, t + 30_000).ok).toBe(true);
    expect(verifyCode(RFC_SECRET, "005924", -1, t - 30_000).ok).toBe(true);
    expect(verifyCode(RFC_SECRET, "005924", -1, t + 60_000).ok).toBe(false);
    expect(verifyCode(RFC_SECRET, "005924", -1, t - 60_000).ok).toBe(false);
  });

  it("rifiuta il riuso (lastUsedStep uguale o maggiore)", () => {
    const t = 1234567890_000;
    expect(verifyCode(RFC_SECRET, "005924", 41152263, t).ok).toBe(false);
    expect(verifyCode(RFC_SECRET, "005924", 41152264, t).ok).toBe(false);
    expect(verifyCode(RFC_SECRET, "005924", 41152262, t).ok).toBe(true);
  });

  it("rifiuta input malformato senza lanciare", () => {
    const t = 1234567890_000;
    for (const bad of ["", "abcdef", "12345", "1234567", "005 924", " 005924", "005924 ", "00592٤"]) {
      expect(verifyCode(RFC_SECRET, bad, -1, t)).toEqual({ ok: false });
    }
    expect(verifyCode("!!non-base32!!", "005924", -1, t)).toEqual({ ok: false });
  });
});

describe("cifratura del segreto", () => {
  const prev = process.env.EMAIL_ENCRYPTION_KEY;
  beforeEach(() => {
    process.env.EMAIL_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.EMAIL_ENCRYPTION_KEY;
    else process.env.EMAIL_ENCRYPTION_KEY = prev;
  });

  it("cifra e decifra tornano uguali; il segreto generato e' base32 da 20 byte", () => {
    const s = generateSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    const blob = encryptSecret(s);
    expect(blob).not.toContain(s);
    expect(decryptSecret(blob)).toBe(s);
  });

  it("un blob manomesso o malformato lancia", () => {
    const [iv, data, tag] = encryptSecret("ABC").split(".");
    const flipped = Buffer.from(data, "base64");
    flipped[0] ^= 1;
    expect(() => decryptSecret(`${iv}.${flipped.toString("base64")}.${tag}`)).toThrow();
    expect(() => decryptSecret("a.b")).toThrow();
  });

  it("la chiave derivata non decifra un blob con la chiave grezza, e viceversa", () => {
    expect(() => decryptSecret(encrypt("ABC"))).toThrow();
    expect(() => decrypt(encryptSecret("ABC"))).toThrow();
  });

  it("senza EMAIL_ENCRYPTION_KEY le funzioni di cifratura lanciano", () => {
    delete process.env.EMAIL_ENCRYPTION_KEY;
    expect(() => encryptSecret("ABC")).toThrow(/EMAIL_ENCRYPTION_KEY/);
    expect(() => hmacRecoveryCode("ABCDE-12345")).toThrow(/EMAIL_ENCRYPTION_KEY/);
  });

  it("l'HMAC dei codici di recupero e' stabile e dipende dal codice", () => {
    const a = hmacRecoveryCode("ABCDE-12345");
    expect(hmacRecoveryCode("ABCDE-12345")).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hmacRecoveryCode("ABCDE-12346")).not.toBe(a);
  });
});

describe("codici di recupero", () => {
  it("sono 10, distinti, nel formato", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) {
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
      expect(normalizeRecoveryCode(c)).toBe(c);
    }
  });

  it("normalizza e rifiuta i formati sbagliati", () => {
    expect(normalizeRecoveryCode("abcde-12345 ")).toBe("ABCDE-12345");
    expect(normalizeRecoveryCode(" abcde 12345")).toBe("ABCDE-12345");
    expect(normalizeRecoveryCode("ABCDE12345")).toBe("ABCDE-12345");
    expect(normalizeRecoveryCode("ABCDE-1234")).toBeNull();
    expect(normalizeRecoveryCode("ABCDE-123456")).toBeNull();
    expect(normalizeRecoveryCode("ABCDE-1234O")).toBeNull();
    expect(normalizeRecoveryCode("")).toBeNull();
  });
});

describe("buildOtpAuthUri e QR", () => {
  it("scappa email e issuer e non contiene altro", () => {
    const uri = buildOtpAuthUri({ secret: "ABC234", email: "a+b&c@x.it", issuer: "Org & Co:1" });
    expect(uri).toBe(
      "otpauth://totp/Org%20%26%20Co%3A1:a%2Bb%26c%40x.it?secret=ABC234&issuer=Org%20%26%20Co%3A1&algorithm=SHA1&digits=6&period=30",
    );
  });

  it("l'issuer predefinito e' Organizzaty", () => {
    expect(buildOtpAuthUri({ secret: "ABC234", email: "a@x.it" })).toContain("issuer=Organizzaty");
  });

  it("qrSvg restituisce un SVG", async () => {
    const svg = await qrSvg(buildOtpAuthUri({ secret: "ABC234", email: "a@x.it" }));
    expect(svg).toContain("<svg");
  });
});
