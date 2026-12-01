import { beforeEach, describe, expect, it, vi } from "vitest";

const { complete, redirect } = vi.hoisted(() => ({
  complete: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  }),
}));
vi.mock("@/modules/password-reset/password-reset.service", () => ({ completePasswordReset: complete }));
vi.mock("next/navigation", () => ({ redirect }));

import { resetPasswordAction } from "./actions";

function form(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

beforeEach(() => vi.clearAllMocks());

describe("resetPasswordAction", () => {
  it("password diverse: errore e nessuna chiamata al servizio", async () => {
    const r = await resetPasswordAction({}, form({ token: "t", password: "password-1", confirm: "password-2" }));
    expect(r.error).toMatch(/non coincidono/);
    expect(complete).not.toHaveBeenCalled();
  });

  it("password debole: messaggio sulla lunghezza, il modulo resta", async () => {
    complete.mockResolvedValue({ ok: false, reason: "weak" });
    const r = await resetPasswordAction({}, form({ token: "t", password: "corta", confirm: "corta" }));
    expect(r).toEqual({ error: "La password deve avere almeno 8 caratteri." });
  });

  it("token non valido: stato invalid, il modulo lascia il posto al link per chiederne un altro", async () => {
    complete.mockResolvedValue({ ok: false, reason: "invalid" });
    const r = await resetPasswordAction({}, form({ token: "t", password: "password-1", confirm: "password-1" }));
    expect(r).toEqual({ invalid: true });
  });

  it("successo: porta al login senza aprire una sessione", async () => {
    complete.mockResolvedValue({ ok: true });
    await expect(
      resetPasswordAction({}, form({ token: "t", password: "password-1", confirm: "password-1" })),
    ).rejects.toThrow("REDIRECT:/login?reimpostata=1");
    expect(complete).toHaveBeenCalledWith({ token: "t", password: "password-1" });
  });
});
