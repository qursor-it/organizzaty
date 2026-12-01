import { beforeEach, describe, expect, it, vi } from "vitest";

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "9.9.9.9" }) }));
vi.mock("@/modules/account-erasure/account-erasure.service", () => ({ confirmAccountErasure: confirm }));

import { confirmAccountErasureAction } from "./actions";

function form(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("confirmAccountErasureAction", () => {
  it("successo: done, con la password se c'e'", async () => {
    confirm.mockResolvedValue({ ok: true });
    expect(await confirmAccountErasureAction({}, form({ token: "t", password: "pw" }))).toEqual({ done: true });
    expect(confirm).toHaveBeenCalledWith({ token: "t", password: "pw", code: null, ip: "9.9.9.9" });
  });

  it("campo vuoto: password non passata (account senza password)", async () => {
    confirm.mockResolvedValue({ ok: true });
    await confirmAccountErasureAction({}, form({ token: "t", password: "" }));
    expect(confirm).toHaveBeenCalledWith({ token: "t", password: undefined, code: null, ip: "9.9.9.9" });
  });

  it("password sbagliata: errore e il modulo resta", async () => {
    confirm.mockResolvedValue({ ok: false, reason: "wrong_password" });
    expect(await confirmAccountErasureAction({}, form({ token: "t", password: "x" }))).toEqual({ error: "La password non è corretta." });
  });

  it("codice a due passaggi: passato al servizio e, se sbagliato, errore senza consumare", async () => {
    confirm.mockResolvedValue({ ok: false, reason: "wrong_code" });
    expect(await confirmAccountErasureAction({}, form({ token: "t", password: "pw", code: "123456" }))).toEqual({ error: "Il codice a due passaggi non è valido." });
    expect(confirm).toHaveBeenCalledWith({ token: "t", password: "pw", code: "123456", ip: "9.9.9.9" });
  });

  it("token non valido o scaduto: stato invalid", async () => {
    confirm.mockResolvedValue({ ok: false, reason: "invalid" });
    expect(await confirmAccountErasureAction({}, form({ token: "t" }))).toEqual({ invalid: true });
    confirm.mockResolvedValue({ ok: false, reason: "expired" });
    expect(await confirmAccountErasureAction({}, form({ token: "t" }))).toEqual({ invalid: true, expired: true });
  });

});
