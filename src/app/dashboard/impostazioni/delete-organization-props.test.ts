import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const noticesReady = vi.hoisted(() => ({ value: true }));
const getDeletionSettings = vi.fn();
vi.mock("@/lib/auth/second-factor", () => ({ requiredSecondFactor: () => Promise.resolve("verify") }));
vi.mock("@/modules/org-deletion/org-deletion.notices", () => ({ deletionNoticesReady: () => noticesReady.value }));
vi.mock("@/modules/org-deletion/org-deletion.repository", () => ({
  getDeletionSettings: () => getDeletionSettings(),
  getOrganizationName: () => Promise.resolve("Acme"),
  userHasPassword: () => Promise.resolve(false),
}));

import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { deleteOrganizationCardProps } from "./delete-organization-props";

const owner = { id: "u1", organizationId: "org1", role: "owner" } as never;
const member = { id: "u2", organizationId: "org1", role: "member" } as never;

beforeEach(() => {
  noticesReady.value = true;
  getDeletionSettings.mockResolvedValue({ graceDays: 14, runEnabled: true });
});
afterEach(() => vi.clearAllMocks());

describe("deleteOrganizationCardProps", () => {
  it("owner: nome, giorni dalle impostazioni, campi di conferma e ritorno", async () => {
    expect(await deleteOrganizationCardProps(owner, "/x#y")).toEqual({
      organizationName: "Acme",
      graceDays: 14,
      hasPassword: false,
      needsCode: true,
      returnTo: "/x#y",
    });
  });

  it("niente scheda: membro, esecuzione spenta, avvisi non pronti, azienda di default", async () => {
    expect(await deleteOrganizationCardProps(member, "/x")).toBeNull();
    getDeletionSettings.mockResolvedValue({ graceDays: 14, runEnabled: false });
    expect(await deleteOrganizationCardProps(owner, "/x")).toBeNull();
    getDeletionSettings.mockResolvedValue({ graceDays: 14, runEnabled: true });
    noticesReady.value = false;
    expect(await deleteOrganizationCardProps(owner, "/x")).toBeNull();
    noticesReady.value = true;
    expect(await deleteOrganizationCardProps({ ...(owner as object), organizationId: DEFAULT_ORGANIZATION_ID } as never, "/x")).toBeNull();
  });
});
