import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ needsSetup: vi.fn(), setupTokenRequired: vi.fn() }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/modules/setup/setup.service", () => ({ needsSetup: m.needsSetup, setupTokenRequired: m.setupTokenRequired }));
vi.mock("./form", () => ({ SetupForm: () => null }));


import SetupPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  m.setupTokenRequired.mockReturnValue(false);
});

describe("pagina /configura", () => {
  it("senza primo avvio da fare e' un 404", async () => {
    m.needsSetup.mockResolvedValue(false);
    await expect(SetupPage()).rejects.toThrow("NOT_FOUND");
  });

  it("con il primo avvio da fare mostra il modulo", async () => {
    m.needsSetup.mockResolvedValue(true);
    const text = JSON.stringify(await SetupPage());
    expect(text).toContain("Prima configurazione");
    expect(text).toContain('"tokenRequired":false');
  });

  it("con il codice richiesto passa al modulo il token della query", async () => {
    m.needsSetup.mockResolvedValue(true);
    m.setupTokenRequired.mockReturnValue(true);
    const text = JSON.stringify(await SetupPage({ searchParams: Promise.resolve({ token: "abc123" }) }));
    expect(text).toContain('"tokenRequired":true');
    expect(text).toContain('"initialToken":"abc123"');
  });
});
