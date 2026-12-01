import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getTotpStatus: vi.fn(),
  leaveProps: vi.fn(),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); } }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: m.getCurrentUser }));
vi.mock("@/modules/users/user.service", () => ({ getProfile: async () => null }));
vi.mock("@/modules/settings/settings.service", () => ({ getSettings: async () => ({ invoicingMode: "professionista", defaultTheme: "system" }) }));
vi.mock("@/modules/api-tokens/apitoken.service", () => ({ listTokens: async () => [] }));
vi.mock("@/modules/totp/totp.service", () => ({ getTotpStatus: m.getTotpStatus }));
vi.mock("./actions", () => ({ logoutAction: vi.fn() }));
vi.mock("./api-tokens", () => ({ ApiTokens: () => null }));
vi.mock("./profile-form", () => ({
  AccountForm: () => null,
  BillingForm: () => null,
  NotificationsForm: () => null,
  PreferencesForm: () => null,
}));
vi.mock("@/app/dashboard/_components/settings-layout", () => ({
  SettingsLayout: () => null,
  SettingsSection: () => null,
}));
vi.mock("./signature-card", () => ({ SignatureCard: () => null }));
vi.mock("./totp-card", () => ({ TotpCard: () => null }));
vi.mock("./leave-organization-card", () => ({ LeaveOrganizationCard: () => null }));
vi.mock("./leave-organization-props", () => ({ leaveOrganizationCardProps: m.leaveProps }));
vi.mock("@/app/dashboard/_components/page-header", () => ({ PageHeader: () => null }));

import ProfiloPage from "./page";

const ME = { id: "u1", name: "Anna", email: "a@example.com", role: "member", via: "ui", isServiceAccount: false };

async function render() {
  return JSON.stringify(await ProfiloPage());
}

beforeEach(() => {
  vi.clearAllMocks();
  m.getCurrentUser.mockResolvedValue(ME);
  m.leaveProps.mockResolvedValue(null);
  m.getTotpStatus.mockResolvedValue({ enabled: true, since: new Date("2026-10-14T08:00:00Z"), unusedRecoveryCodes: 8, mandatory: false });
});

describe("card del codice a due passaggi nel Profilo", () => {
  it("utente normale nel cloud: la card c'e', con lo stato e la data formattata", async () => {
    const text = await render();
    expect(m.getTotpStatus).toHaveBeenCalledWith("u1");
    expect(text).toContain('"enabled":true');
    expect(text).toContain('"since":"14/10/2026"');
    expect(text).toContain('"unusedRecoveryCodes":8');
    expect(text).toContain('"mandatory":false');
  });

  it("spento: since nullo", async () => {
    m.getTotpStatus.mockResolvedValue({ enabled: false, since: null, unusedRecoveryCodes: 0, mandatory: false });
    expect(await render()).toContain('"since":null');
  });

  it.each([
    ["sessione di supporto", { ...ME, via: "support" }],
    ["token API", { ...ME, via: "api" }],
    ["connettore", { ...ME, via: "mcp" }],
    ["account macchina", { ...ME, isServiceAccount: true }],
  ])("%s: niente card e nessuna lettura dello stato", async (_n, actor) => {
    m.getCurrentUser.mockResolvedValue(actor);
    expect(await render()).not.toContain('"unusedRecoveryCodes"');
    expect(m.getTotpStatus).not.toHaveBeenCalled();
  });
});

describe("scheda Lascia l'azienda nel Profilo", () => {
  it("con le props: la scheda c'e', con il ritorno alla stessa scheda", async () => {
    m.leaveProps.mockResolvedValue({ counts: {}, lastOwner: false, keepsAccount: false, attachmentsOverCap: false, hasPassword: true, needsCode: false, returnTo: "/dashboard/profilo#lascia-azienda" });
    const text = await render();
    expect(m.leaveProps).toHaveBeenCalledWith(ME, "/dashboard/profilo#lascia-azienda");
    expect(text).toContain('"returnTo":"/dashboard/profilo#lascia-azienda"');
  });

  it("senza props: niente scheda", async () => {
    expect(await render()).not.toContain('"returnTo"');
  });
});
