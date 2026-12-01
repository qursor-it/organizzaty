import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn().mockResolvedValue({ id: "o1" }) }));
vi.mock("@/modules/settings/settings.service", () => ({
  updateSettings: vi.fn(),
  setBrandLogo: vi.fn(),
  removeBrandLogo: vi.fn(),
  updateCompanyIdentity: vi.fn(),
}));
vi.mock("@/modules/invoices/invoicing-mode.service", () => ({ changeInvoicingMode: vi.fn(), updateCompanyNumbering: vi.fn() }));
vi.mock("@/modules/api-tokens/apitoken.service", () => ({ createConnectorToken: vi.fn(), revokeMcpToken: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

/** Salva il form e restituisce ciò che arriva al service. */
async function save(fields: Record<string, string | string[]>) {
  vi.resetModules();
  const { updateSettings } = await import("@/modules/settings/settings.service");
  const { updateSettingsAction } = await import("./actions");
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) fd.append(k, x);
  await updateSettingsAction({}, fd);
  return vi.mocked(updateSettings).mock.calls.at(-1)?.[1] as Record<string, string>;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("updateSettingsAction", () => {
  it("salva promemoria dei task fermi e la sua notifica Discord", async () => {
    const data = await save({ taskStaleReminderDays: "7", discordNotifyTaskStale: ["false", "on"] });

    expect(data).toMatchObject({ taskStaleReminderDays: "7", discordNotifyTaskStale: "true" });
  });

  it("una checkbox tolta vale false (resta solo il campo nascosto)", async () => {
    const data = await save({ discordNotifyTaskStale: "false" });

    expect(data.discordNotifyTaskStale).toBe("false");
  });

  it("salva solo i campi del form inviato: le altre sezioni non si toccano", async () => {
    const data = await save({ taskAutoArchiveDays: "30" });

    expect(data).toEqual({ taskAutoArchiveDays: "30" });
  });

});

describe("azioni della fatturazione", () => {
  it("changeInvoicingModeAction passa la modalità al service e rivalida la pagina", async () => {
    const { changeInvoicingMode } = await import("@/modules/invoices/invoicing-mode.service");
    const { changeInvoicingModeAction } = await import("./actions");
    const fd = new FormData();
    fd.set("mode", "azienda");
    expect(await changeInvoicingModeAction(fd)).toEqual({ ok: true });
    expect(changeInvoicingMode).toHaveBeenCalledWith({ id: "o1" }, { mode: "azienda" });
  });

  it("restituisce l'errore del service invece di lanciarlo (in produzione il messaggio andrebbe perso)", async () => {
    const { changeInvoicingMode } = await import("@/modules/invoices/invoicing-mode.service");
    const { ConflictError } = await import("@/lib/errors");
    vi.mocked(changeInvoicingMode).mockRejectedValueOnce(new ConflictError("Ci sono già 3 fatture del 2026"));
    const { changeInvoicingModeAction } = await import("./actions");
    const fd = new FormData();
    fd.set("mode", "azienda");
    expect(await changeInvoicingModeAction(fd)).toEqual({ ok: false, error: "Ci sono già 3 fatture del 2026" });
  });

  it("updateCompanyIdentityAction invia tutti i campi del form, anche vuoti (vuoto = azzera)", async () => {
    const { updateCompanyIdentity } = await import("@/modules/settings/settings.service");
    const { updateCompanyIdentityAction } = await import("./actions");
    const fd = new FormData();
    fd.set("companyLegalName", "Acme Srl");
    fd.set("companyDefaultMoneyAccountId", "none");
    await updateCompanyIdentityAction({}, fd);
    const data = vi.mocked(updateCompanyIdentity).mock.calls.at(-1)?.[1] as Record<string, string>;
    expect(data.companyLegalName).toBe("Acme Srl");
    expect(data.companyVatNumber).toBe("");
    expect(data.companyDefaultMoneyAccountId).toBe(""); // "none" del select = nessun conto
  });
});

describe("generateMcpTokenAction", () => {
  it("emette il token anche se l'azienda non ha ancora il service account: lo crea il service", async () => {
    const { createConnectorToken } = await import("@/modules/api-tokens/apitoken.service");
    const { generateMcpTokenAction } = await import("./actions");
    vi.mocked(createConnectorToken).mockResolvedValueOnce({ token: "hubm_abc", record: {} } as never);

    const res = await generateMcpTokenAction();

    expect(createConnectorToken).toHaveBeenCalledWith({ id: "o1" }, expect.objectContaining({ name: expect.any(String) }));
    expect(res.error).toBeUndefined();
    expect(res.url).toContain("/api/mcp/k/hubm_abc");
  });

  it("un non-owner riceve l'errore del service, senza URL", async () => {
    const { createConnectorToken } = await import("@/modules/api-tokens/apitoken.service");
    const { PermissionDeniedError } = await import("@/lib/errors");
    const { generateMcpTokenAction } = await import("./actions");
    vi.mocked(createConnectorToken).mockRejectedValueOnce(new PermissionDeniedError("Solo owner può emettere il token del connettore"));

    const res = await generateMcpTokenAction();

    expect(res.url).toBeUndefined();
    expect(res.error).toContain("owner");
  });
});
