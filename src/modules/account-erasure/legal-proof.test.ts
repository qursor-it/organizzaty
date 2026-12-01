import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { legalProofHmac } from "./legal-proof";

const OLD = process.env.EMAIL_ENCRYPTION_KEY;
beforeAll(() => {
  process.env.EMAIL_ENCRYPTION_KEY = randomBytes(32).toString("base64");
});
afterAll(() => {
  if (OLD === undefined) delete process.env.EMAIL_ENCRYPTION_KEY;
  else process.env.EMAIL_ENCRYPTION_KEY = OLD;
});

describe("legalProofHmac", () => {
  it("e' stabile e porta la versione 1", () => {
    const a = legalProofHmac("mario@example.com");
    expect(legalProofHmac("mario@example.com")).toEqual(a);
    expect(a.keyVersion).toBe(1);
    expect(a.hmac).toMatch(/^[0-9a-f]{64}$/);
  });

  it("cambia con l'email", () => {
    expect(legalProofHmac("a@example.com").hmac).not.toBe(legalProofHmac("b@example.com").hmac);
  });

  it("normalizza maiuscole e spazi come fa l'app", () => {
    expect(legalProofHmac("  Mario@Example.COM ").hmac).toBe(legalProofHmac("mario@example.com").hmac);
  });

  it("dipende dalla chiave", () => {
    const first = legalProofHmac("a@example.com").hmac;
    process.env.EMAIL_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    expect(legalProofHmac("a@example.com").hmac).not.toBe(first);
  });

  it("senza chiave lancia", () => {
    const saved = process.env.EMAIL_ENCRYPTION_KEY;
    delete process.env.EMAIL_ENCRYPTION_KEY;
    expect(() => legalProofHmac("a@example.com")).toThrow();
    process.env.EMAIL_ENCRYPTION_KEY = saved;
  });
});
