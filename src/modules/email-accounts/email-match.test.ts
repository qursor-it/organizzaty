import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

beforeEach(() => {
  vi.stubEnv("HUB_INTERNAL_EMAIL_DOMAINS", "qursor.it");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

import {
  buildMatchCandidates,
  emailDomain,
  isCompanyDomain,
  isInternalAddress,
} from "./email-match";

describe("isInternalAddress", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["Mario@Qursor.IT", true],
    ["x@altro.com", true],
    ["mario@cliente.it", false],
    ["senza-chiocciola", false],
  ])("%s → %s", (address, expected) => {
    vi.stubEnv("HUB_INTERNAL_EMAIL_DOMAINS", "qursor.it, Altro.com");
    expect(isInternalAddress(address)).toBe(expected);
  });

  it("senza HUB_INTERNAL_EMAIL_DOMAINS nessun dominio e' interno", () => {
    vi.stubEnv("HUB_INTERNAL_EMAIL_DOMAINS", "");
    expect(isInternalAddress("x@qursor.it")).toBe(false);
    expect(isCompanyDomain("qursor.it")).toBe(true);
  });

  it("l'elenco si legge a ogni chiamata", () => {
    vi.stubEnv("HUB_INTERNAL_EMAIL_DOMAINS", "uno.it");
    expect(isInternalAddress("x@uno.it")).toBe(true);
    vi.stubEnv("HUB_INTERNAL_EMAIL_DOMAINS", "due.it");
    expect(isInternalAddress("x@uno.it")).toBe(false);
  });
});

describe("buildMatchCandidates", () => {
  it("raccoglie mittente e tutti i destinatari normalizzati, senza duplicati", () => {
    expect(
      buildMatchCandidates(
        "Mario@Cliente.it",
        "Info@Test.it, Anna@Altro.it , mario@cliente.it",
        ["info@test.it"],
      ),
    ).toEqual(["mario@cliente.it", "anna@altro.it"]);
  });

  it("esclude indirizzi interni e campi vuoti", () => {
    expect(
      buildMatchCandidates("collega@qursor.it", "anna@altro.it, ", []),
    ).toEqual(["anna@altro.it"]);
  });
});

describe("isCompanyDomain", () => {
  it.each([
    ["dolcevita.it", true],
    ["qursor.it", false],
    ["gmail.com", false],
    ["studio.pec.it", false],
  ])("%s → %s", (domain, expected) => {
    expect(isCompanyDomain(domain)).toBe(expected);
  });

  it("il dominio si legge dall'indirizzo, senza maiuscole", () => {
    expect(emailDomain(" Anna@Ferrari.IT")).toBe("ferrari.it");
    expect(emailDomain("senza-chiocciola")).toBeNull();
  });
});
