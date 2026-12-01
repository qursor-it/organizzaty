import { afterEach, describe, expect, it, vi } from "vitest";

import { hasFeature, type Feature } from "./edition";

const FEATURES: Feature[] = ["planLimits", "billing", "supportAccess"];

describe("hasFeature", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("ospitata da Qursor (ORGANIZZATY_HOSTED=true): tutte le funzioni sono accese", () => {
    vi.stubEnv("ORGANIZZATY_HOSTED", "true");
    expect(FEATURES.every((f) => hasFeature(f))).toBe(true);
  });

  it.each([undefined, "false", "1", "TRUE", ""])("con ORGANIZZATY_HOSTED=%s tutte le funzioni sono spente", (value) => {
    if (value === undefined) vi.stubEnv("ORGANIZZATY_HOSTED", undefined as unknown as string);
    else vi.stubEnv("ORGANIZZATY_HOSTED", value);
    expect(FEATURES.some((f) => hasFeature(f))).toBe(false);
  });

  it("il valore si legge a ogni chiamata, non all'import", () => {
    vi.stubEnv("ORGANIZZATY_HOSTED", "true");
    expect(hasFeature("planLimits")).toBe(true);
    vi.stubEnv("ORGANIZZATY_HOSTED", "false");
    expect(hasFeature("planLimits")).toBe(false);
  });
});
