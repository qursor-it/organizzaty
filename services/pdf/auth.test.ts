import { describe, expect, it } from "vitest";
import {
  isAuthorized,
  MissingPdfSecretError,
  PDF_SECRET_HEADER,
  requirePdfSecret,
} from "./auth";

/**
 * Il resto del sidecar (coda, timeout, Chromium) vive dietro `playwright-core`
 * e si prova con `scripts/pdf-smoke.mjs` su un sidecar vero; qui si prova la
 * sola regola di sicurezza, che è anche l'unica parte pura del servizio.
 */

const SECRET = "segreto-dedicato-del-canale-pdf";

describe("requirePdfSecret", () => {
  it.each([
    // Il cuore del fix: il container di stampa non deve più possedere la chiave
    // di firma delle sessioni, quindi non può nemmeno usarla per autenticarsi.
    ["solo i segreti di sessione", { AUTH_SECRET: SECRET, NEXTAUTH_SECRET: SECRET }],
    ["ambiente vuoto", {}],
    ["segreto bianco", { PDF_INTERNAL_SECRET: "   " }],
  ])("%s: il sidecar non parte, e l'errore nomina la variabile", (_caso, env) => {
    expect(() => requirePdfSecret(env)).toThrow(MissingPdfSecretError);
    expect(() => requirePdfSecret(env)).toThrow(/PDF_INTERNAL_SECRET/);
  });

  it("segreto dedicato impostato: restituito senza spazi di contorno", () => {
    expect(requirePdfSecret({ PDF_INTERNAL_SECRET: ` ${SECRET} ` })).toBe(SECRET);
  });
});

describe("isAuthorized", () => {
  it.each([
    ["header uguale al segreto", SECRET, true],
    ["header diverso, stessa lunghezza", `${SECRET.slice(0, -1)}X`, false],
    ["header di lunghezza diversa", `${SECRET}-in-piu`, false],
    ["header vuoto", "", false],
    ["header assente", undefined, false],
  ])("%s → %s", (_caso, provided, atteso) => {
    const headers = provided === undefined ? {} : { [PDF_SECRET_HEADER]: provided };
    expect(isAuthorized(headers, SECRET)).toBe(atteso);
  });
});
