import { describe, it, expect } from "vitest";
import { hashToken, generateApiToken, parseBearer } from "./api-token";

describe("hashToken", () => {
  it("produce un hash SHA-256 esadecimale deterministico, diverso per token diversi", () => {
    const h = hashToken("hub_abc123");
    expect(h).toHaveLength(64);
    expect(h).toMatch(/^[0-9a-f]+$/);
    expect(hashToken("hub_abc123")).toBe(h);
    expect(hashToken("hub_aaa")).not.toBe(hashToken("hub_bbb"));
  });
});

describe("generateApiToken", () => {
  it("il token presentato all'utente inizia con hub_", () => {
    const { token } = generateApiToken();
    expect(token).toMatch(/^hub_/);
  });

  // Il prefisso non è il controllo (quello è ApiToken.kind, provato negli
  // integration test): rende riconoscibile a occhio un token del connettore
  // in un log o in un incolla.
  it("un token del connettore si distingue dal prefisso", () => {
    expect(generateApiToken("mcp").token).toMatch(/^hub_mcp_/);
    expect(generateApiToken("api").token).not.toMatch(/^hub_mcp_/);
  });

  it("tokenHash è l'hash SHA-256 del token", () => {
    const { token, tokenHash } = generateApiToken();
    expect(tokenHash).toBe(hashToken(token));
  });

  it("genera token univoci ad ogni chiamata", () => {
    const a = generateApiToken();
    const b = generateApiToken();
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).not.toBe(b.tokenHash);
  });
});

describe("parseBearer", () => {
  it("estrae il token da un header Bearer valido", () => {
    expect(parseBearer("Bearer hub_abc123")).toBe("hub_abc123");
  });

  it("è case-insensitive sul prefisso bearer", () => {
    expect(parseBearer("bearer hub_abc123")).toBe("hub_abc123");
    expect(parseBearer("BEARER hub_abc123")).toBe("hub_abc123");
  });

  it("ritorna null se l'header è null o assente", () => {
    expect(parseBearer(null)).toBeNull();
  });

  it("ritorna null se il formato non è Bearer", () => {
    expect(parseBearer("Basic dXNlcjpwYXNz")).toBeNull();
    expect(parseBearer("hub_abc123")).toBeNull();
    expect(parseBearer("")).toBeNull();
  });

  it("tollera spazi extra attorno all'header", () => {
    expect(parseBearer("  Bearer hub_abc123  ")).toBe("hub_abc123");
  });
});
