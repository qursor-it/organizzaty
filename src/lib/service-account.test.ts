import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { SERVICE_ACCOUNT_EMAIL, serviceAccountEmailFor } from "./service-account";

describe("SERVICE_ACCOUNT_EMAIL", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("senza HUB_SERVICE_ACCOUNT_EMAIL e' claude@organizzaty.local", async () => {
    vi.stubEnv("HUB_SERVICE_ACCOUNT_EMAIL", "");
    vi.unstubAllEnvs();
    delete process.env.HUB_SERVICE_ACCOUNT_EMAIL;
    vi.resetModules();
    const mod = await import("./service-account");
    expect(mod.SERVICE_ACCOUNT_EMAIL).toBe("claude@organizzaty.local");
  });

  it("con la variabile vuota o di soli spazi torna al default", async () => {
    for (const v of ["", "   "]) {
      vi.stubEnv("HUB_SERVICE_ACCOUNT_EMAIL", v);
      vi.resetModules();
      const mod = await import("./service-account");
      expect(mod.SERVICE_ACCOUNT_EMAIL).toBe("claude@organizzaty.local");
    }
  });

  it("con la variabile vale quella", async () => {
    vi.stubEnv("HUB_SERVICE_ACCOUNT_EMAIL", "bot@esempio.it");
    vi.resetModules();
    const mod = await import("./service-account");
    expect(mod.SERVICE_ACCOUNT_EMAIL).toBe("bot@esempio.it");
  });
});

describe("serviceAccountEmailFor", () => {
  it("per l'azienda di default resta l'email di sempre: l'account esistente e i suoi token non cambiano", () => {
    expect(serviceAccountEmailFor(DEFAULT_ORGANIZATION_ID)).toBe(SERVICE_ACCOUNT_EMAIL);
  });

  it("per le altre aziende è la stessa casella con +<azienda>, nello stesso dominio", () => {
    const [local, domain] = SERVICE_ACCOUNT_EMAIL.split("@");
    expect(serviceAccountEmailFor("clx0abc123")).toBe(`${local}+clx0abc123@${domain}`);
  });

  it("due aziende non condividono l'email", () => {
    expect(serviceAccountEmailFor("org-a")).not.toBe(serviceAccountEmailFor("org-b"));
  });

  it("un id con caratteri fuori da [A-Za-z0-9_-] è rifiutato", () => {
    expect(() => serviceAccountEmailFor("a@b")).toThrow();
    expect(() => serviceAccountEmailFor("")).toThrow();
  });
});
