import { beforeEach, describe, expect, it, vi } from "vitest";

const { requirePlatformAdmin } = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn() }));
vi.mock("@/lib/platform/as-platform", () => ({ requirePlatformAdmin }));
vi.mock("next/link", () => ({ default: () => null }));
// Il menu account tira dentro l'autenticazione: qui conta solo che riceva l'email come prop.
vi.mock("@/components/layout/nav-user", () => ({ NavUser: () => null }));

import PlatformLayout from "./layout";

beforeEach(() => vi.clearAllMocks());

describe("layout del pannello", () => {
  it("chiama il cancello e, se risponde 404, non rende niente", async () => {
    requirePlatformAdmin.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(PlatformLayout({ children: null })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(requirePlatformAdmin).toHaveBeenCalledTimes(1);
  });

  it("con un amministratore rende l'intestazione con le quattro voci", async () => {
    requirePlatformAdmin.mockResolvedValue({ id: "u1", email: "admin@example.com", name: "Admin" });
    const tree = await PlatformLayout({ children: null });
    const text = JSON.stringify(tree);
    for (const label of ["Aziende", "Fasce e impostazioni", "Registro", "Sicurezza"]) expect(text).toContain(label);
    expect(text).toContain("admin@example.com");
  });
});
