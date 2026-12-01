import { describe, expect, it } from "vitest";
import { generateToken, hashToken } from "./token-hash";

describe("token", () => {
  it("è casuale, lungo 43 e url-safe", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
  it("l'hash è sha256 esadecimale, stabile e diverso dal token", () => {
    const t = generateToken();
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toContain(t);
  });
});
