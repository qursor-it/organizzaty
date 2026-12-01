import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  requirePlatformAdmin: vi.fn(),
  getOrganizationDetail: vi.fn(),
  listPlanOptions: vi.fn(),
  getOwnerInvitationPanel: vi.fn(),
  findActiveGrant: vi.fn(),
  hasFeature: vi.fn(),
  listTotpMembers: vi.fn(),
}));
vi.mock("@/lib/platform/as-platform", () => ({ requirePlatformAdmin: m.requirePlatformAdmin }));
vi.mock("@/lib/edition", () => ({ hasFeature: m.hasFeature }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/platform/owner-invitation.service", () => ({ getOwnerInvitationPanel: m.getOwnerInvitationPanel }));
vi.mock("@/modules/platform/platform.service", () => ({
  getOrganizationDetail: m.getOrganizationDetail,
  listPlanOptions: m.listPlanOptions,
  listTotpMembers: m.listTotpMembers,
  findOrganizationWithoutSubscription: vi.fn(),
}));
vi.mock("@/modules/platform/platform.deletion-panel", () => ({ getDeletionPanel: vi.fn(async () => undefined) }));
vi.mock("@/modules/support/support.service", () => ({ findActiveGrant: m.findActiveGrant }));
vi.mock("./organization-actions", () => ({ OrganizationActions: () => null, SupportAccessSwitch: () => null }));
vi.mock("./owner-invitation-panel", () => ({ OwnerInvitationPanel: () => null }));
vi.mock("./totp-section", () => ({ TotpSection: () => null }));
vi.mock("./support-entry", () => ({ SupportEntry: () => null }));
vi.mock("../../_components/audit-table", () => ({ AuditTable: () => null }));
vi.mock("../../_components/state-badge", () => ({ StateBadge: () => null }));

import PlatformOrganizationPage from "./page";

const SPENTO = "Accesso del supporto spento per questa azienda";

function detail(supportAccessEnabled: boolean) {
  return {
    organization: {
      id: "org1",
      name: "Azienda Prova",
      ownerName: null,
      ownerEmail: null,
      createdAt: new Date(),
      lastLoginAt: null,
      planName: "Team",
      planKey: "team",
      trialEndsAt: null,
      state: "active",
      users: 1,
      storageUsedBytes: 0,
      storageLimitBytes: null,
    },
    subscription: {
      status: "active",
      source: "manual",
      currentPeriodEndsAt: null,
      lockedSince: null,
      storageLimitBytesOverride: null,
      userLimitOverride: null,
      modulesOverride: [],
      supportAccessEnabled,
      note: null,
    },
    usersLimit: null,
    audit: [],
  };
}

async function render() {
  const tree = await PlatformOrganizationPage({ params: Promise.resolve({ id: "org1" }) });
  return JSON.stringify(tree);
}

beforeEach(() => {
  vi.clearAllMocks();
  m.requirePlatformAdmin.mockResolvedValue({ id: "a1", email: "a@example.com", name: "Admin" });
  m.listPlanOptions.mockResolvedValue([]);
  m.getOwnerInvitationPanel.mockResolvedValue(null);
  m.hasFeature.mockReturnValue(true);
  m.listTotpMembers.mockResolvedValue([{ userId: "u1", name: "Anna", email: "anna@example.com", since: new Date("2026-10-14T08:00:00Z"), isPlatformAdmin: false }]);
  m.findActiveGrant.mockResolvedValue({ id: "g1", expiresAt: new Date("2030-01-01T10:00:00Z") });
});

describe("scheda dell'azienda: accesso del supporto", () => {
  it("spento: dice che e' spento, non cerca il consenso e non offre l'ingresso", async () => {
    m.getOrganizationDetail.mockResolvedValue(detail(false));
    const text = await render();
    expect(text).toContain(SPENTO);
    expect(m.findActiveGrant).not.toHaveBeenCalled();
    expect(text).not.toContain('"until"');
    expect(text).toContain('"supportAccessEnabled":false');
  });

  it("acceso con un consenso vivo: offre l'ingresso", async () => {
    m.getOrganizationDetail.mockResolvedValue(detail(true));
    const text = await render();
    expect(text).not.toContain(SPENTO);
    expect(m.findActiveGrant).toHaveBeenCalledWith("org1");
    expect(text).toContain('"until"');
    expect(text).toContain('"supportAccessEnabled":true');
  });

  it("acceso senza consenso: niente ingresso e niente scritta di spento", async () => {
    m.getOrganizationDetail.mockResolvedValue(detail(true));
    m.findActiveGrant.mockResolvedValue(null);
    const text = await render();
    expect(text).not.toContain(SPENTO);
    expect(text).not.toContain('"until"');
    expect(text).toContain("non ha dato il consenso");
  });

  it("senza la funzione supportAccess la sezione non c'e' e l'interruttore non si offre", async () => {
    m.hasFeature.mockReturnValue(false);
    m.getOrganizationDetail.mockResolvedValue(detail(true));
    const text = await render();
    expect(text).not.toContain(SPENTO);
    expect(text).not.toContain('"supportAccessEnabled"');
    expect(m.findActiveGrant).not.toHaveBeenCalled();
  });
});

describe("scheda dell'azienda: codice a due passaggi", () => {
  it("c'e' la sezione, con i membri letti per quell'azienda e la data formattata", async () => {
    m.getOrganizationDetail.mockResolvedValue(detail(false));
    const text = await render();
    expect(m.listTotpMembers).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }), "org1");
    expect(text).toContain("Codice a due passaggi");
    expect(text).toContain('"organizationId":"org1"');
    expect(text).toContain('"since":"14/10/2026"');
    expect(text).toContain('"isPlatformAdmin":false');
  });

});
