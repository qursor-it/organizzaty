import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(),
  verifyPassword: vi.fn(),
  requiredSecondFactor: vi.fn(),
  verifySecondFactor: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ platformDb: { user: { findUnique: m.findUnique } } }));
vi.mock("./password", () => ({ verifyPassword: m.verifyPassword }));
vi.mock("./second-factor", () => ({ requiredSecondFactor: m.requiredSecondFactor }));
vi.mock("@/modules/totp/totp.service", () => ({ verifySecondFactor: m.verifySecondFactor }));

import { resetRateLimitStateForTests } from "@/lib/rate-limit";
import type { AuthUser } from "@/lib/access-control/core";
import { PermissionDeniedError, RateLimitedError } from "@/lib/errors";
import { confirmSensitiveAction } from "./recent-auth";

const actor = { id: "u1", role: "owner", isActive: true } as AuthUser;

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimitStateForTests();
  m.findUnique.mockResolvedValue({ passwordHash: "hash" });
  m.verifyPassword.mockImplementation(async (plain: string) => plain === "giusta");
  m.requiredSecondFactor.mockResolvedValue(null);
  m.verifySecondFactor.mockResolvedValue({ ok: true });
});

describe("confirmSensitiveAction con la password", () => {
  it("password giusta: ok", async () => {
    await expect(confirmSensitiveAction(actor, { password: "giusta" })).resolves.toBeUndefined();
  });

  it("password sbagliata o mancante: rifiutata", async () => {
    await expect(confirmSensitiveAction(actor, { password: "sbagliata" })).rejects.toThrow("Password non corretta");
    await expect(confirmSensitiveAction(actor, {})).rejects.toThrow("Scrivi la tua password");
  });

  it("password piu' TOTP: serve anche il codice", async () => {
    m.requiredSecondFactor.mockResolvedValue("verify");
    await expect(confirmSensitiveAction(actor, { password: "giusta" })).rejects.toThrow("codice");
    m.verifySecondFactor.mockResolvedValue({ ok: false, reason: "invalid" });
    await expect(confirmSensitiveAction(actor, { password: "giusta", code: "000000" })).rejects.toThrow(
      "Codice non valido",
    );
    m.verifySecondFactor.mockResolvedValue({ ok: true });
    await expect(confirmSensitiveAction(actor, { password: "giusta", code: "123456" })).resolves.toBeUndefined();
    expect(m.verifySecondFactor).toHaveBeenLastCalledWith("u1", "123456", "totp");
  });

  it("password sbagliata: il codice non si consuma", async () => {
    m.requiredSecondFactor.mockResolvedValue("verify");
    await expect(confirmSensitiveAction(actor, { password: "no", code: "123456" })).rejects.toThrow();
    expect(m.verifySecondFactor).not.toHaveBeenCalled();
  });
});

describe("limite dei tentativi", () => {
  it("dopo 5 password sbagliate il sesto tentativo e' limitato, anche con la password giusta", async () => {
    for (let i = 0; i < 5; i++) {
      await expect(confirmSensitiveAction(actor, { password: "no" })).rejects.toThrow("Password non corretta");
    }
    await expect(confirmSensitiveAction(actor, { password: "giusta" })).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("un successo azzera il contatore", async () => {
    for (let i = 0; i < 4; i++) await expect(confirmSensitiveAction(actor, { password: "no" })).rejects.toThrow();
    await confirmSensitiveAction(actor, { password: "giusta" });
    for (let i = 0; i < 4; i++) await expect(confirmSensitiveAction(actor, { password: "no" })).rejects.toThrow("Password non corretta");
  });

  it("il contatore e' per utente", async () => {
    for (let i = 0; i < 6; i++) await confirmSensitiveAction(actor, { password: "no" }).catch(() => undefined);
    await expect(confirmSensitiveAction({ ...actor, id: "u2" }, { password: "giusta" })).resolves.toBeUndefined();
  });

  it("anche i tentativi di codice sono limitati", async () => {
    m.requiredSecondFactor.mockResolvedValue("verify");
    m.verifySecondFactor.mockResolvedValue({ ok: false, reason: "invalid" });
    for (let i = 0; i < 5; i++) {
      await expect(confirmSensitiveAction(actor, { password: "giusta", code: "0" })).rejects.toThrow("Codice non valido");
      // la password giusta azzererebbe solo a successo completo: qui la conferma fallisce sempre al codice
    }
    await expect(confirmSensitiveAction(actor, { password: "giusta", code: "0" })).rejects.toBeInstanceOf(RateLimitedError);
  });
});

describe("confirmSensitiveAction senza password", () => {
  beforeEach(() => m.findUnique.mockResolvedValue({ passwordHash: null }));

  it("rifiuta sempre e manda a Password dimenticata", async () => {
    await expect(confirmSensitiveAction(actor, {})).rejects.toThrow(
      "Imposta prima una password da Password dimenticata",
    );
    await expect(confirmSensitiveAction(actor, { password: "giusta" })).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("con TOTP il codice non si consuma", async () => {
    m.requiredSecondFactor.mockResolvedValue("verify");
    await expect(confirmSensitiveAction(actor, { code: "123456" })).rejects.toThrow("Password dimenticata");
    expect(m.verifySecondFactor).not.toHaveBeenCalled();
  });
});
