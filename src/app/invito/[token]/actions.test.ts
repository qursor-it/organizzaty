import { beforeEach, describe, expect, it, vi } from "vitest";

const { accept, redirect } = vi.hoisted(() => ({
  accept: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("@/modules/invitations/invitation.accept", () => ({ acceptInvitationWithPassword: accept }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    redirect(url);
    throw new Error("NEXT_REDIRECT");
  },
}));

import { acceptInvitationAction } from "./actions";

function form(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

const base = { token: "tok", name: "Luisa", password: "password-lunga", confirm: "password-lunga" };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("acceptInvitationAction", () => {
  it("due password diverse: errore nel modulo, nessuna accettazione", async () => {
    const res = await acceptInvitationAction({}, form({ ...base, confirm: "altra-password" }));
    expect(res.error).toBe("Le due password non coincidono.");
    expect(accept).not.toHaveBeenCalled();
  });

  it("successo: porta al login con il messaggio, senza aprire sessioni", async () => {
    accept.mockResolvedValue({ ok: true, email: "luisa@example.it" });
    await expect(acceptInvitationAction({}, form(base))).rejects.toThrow("NEXT_REDIRECT");
    expect(accept).toHaveBeenCalledWith({ token: "tok", password: "password-lunga", name: "Luisa" });
    expect(redirect).toHaveBeenCalledWith("/login?invitoAccettato=1");
  });

  it("password debole: errore nel modulo, che resta", async () => {
    accept.mockResolvedValue({ ok: false, state: "weak_password" });
    const res = await acceptInvitationAction({}, form({ ...base, password: "corta", confirm: "corta" }));
    expect(res).toEqual({ error: "La password deve avere almeno 8 caratteri." });
  });

  it.each(["used", "expired", "revoked", "invalid", "email_taken", "unavailable"] as const)(
    "esito %s: il modulo lascia il posto al messaggio",
    async (state) => {
      accept.mockResolvedValue({ ok: false, state });
      expect(await acceptInvitationAction({}, form(base))).toEqual({ failure: state });
    },
  );

  it("un guasto del servizio e' un errore generico, non un 500, e il log non porta il token", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    accept.mockRejectedValue(new Error("Subscription mancante per tok"));
    expect(await acceptInvitationAction({}, form(base))).toEqual({ failure: "error" });
    expect(log.mock.calls.flat().join(" ")).not.toContain("tok");
    log.mockRestore();
  });
});
