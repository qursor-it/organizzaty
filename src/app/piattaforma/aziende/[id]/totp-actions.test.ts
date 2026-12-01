import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requirePlatformAdmin: vi.fn(), resetUserTotp: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("@/lib/platform/as-platform", () => ({ requirePlatformAdmin: m.requirePlatformAdmin }));
vi.mock("@/modules/platform/platform.service", () => ({ resetUserTotp: m.resetUserTotp }));

import { resetUserTotpAction } from "./totp-actions";

const ADMIN = { id: "a1", email: "a@example.com", name: "Operatore" };
function form(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.requirePlatformAdmin.mockResolvedValue(ADMIN);
});

describe("resetUserTotpAction", () => {
  it("passa al servizio l'amministratore del cancello, l'azienda, l'utente e il motivo, poi rinfresca la scheda", async () => {
    m.resetUserTotp.mockResolvedValue(undefined);
    const out = await resetUserTotpAction({}, form({ organizationId: "org1", userId: "u1", reason: "Ha perso telefono e codici" }));
    expect(m.resetUserTotp).toHaveBeenCalledWith(ADMIN, "org1", "u1", "Ha perso telefono e codici");
    expect(out.ok).toBe(true);
    expect(m.revalidatePath).toHaveBeenCalledWith("/piattaforma/aziende/org1");
  });

  it("chi non e' amministratore con il secondo passo non arriva al servizio (il cancello risponde 404)", async () => {
    m.requirePlatformAdmin.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(resetUserTotpAction({}, form({ organizationId: "org1", userId: "u1", reason: "Ha perso telefono e codici" }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(m.resetUserTotp).not.toHaveBeenCalled();
  });

  it("l'errore del servizio arriva come messaggio, senza rinfrescare", async () => {
    m.resetUserTotp.mockRejectedValue(new Error("Un amministratore della piattaforma non si azzera da qui: usa lo script platform:admin reset-totp"));
    const out = await resetUserTotpAction({}, form({ organizationId: "org1", userId: "u1", reason: "Ha perso telefono e codici" }));
    expect(out.error).toContain("usa lo script");
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("id mancanti: errore di validazione, servizio non chiamato", async () => {
    const out = await resetUserTotpAction({}, form({ organizationId: "org1", reason: "Ha perso telefono e codici" }));
    expect(out.error).toBeTruthy();
    expect(m.resetUserTotp).not.toHaveBeenCalled();
  });
});
