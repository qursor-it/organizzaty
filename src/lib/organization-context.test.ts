import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/request-organization", () => ({ requestOrganizationId: vi.fn(async () => null) }));

import { requestOrganizationId } from "@/lib/auth/request-organization";
import { MissingOrganizationError, currentOrganizationId, currentOrganizationIdOrNull, withOrganization } from "./organization-context";

describe("contesto dell'azienda", () => {
  it("withOrganization vale per tutta la catena asincrona, anche dopo un await e in un timer", async () => {
    await withOrganization("org-a", async () => {
      await new Promise((r) => setTimeout(r, 1));
      expect(await currentOrganizationId()).toBe("org-a");
      await new Promise<void>((r) => setTimeout(async () => {
        expect(await currentOrganizationId()).toBe("org-a");
        r();
      }, 1));
    });
  });

  it("i contesti annidati vincono su quelli esterni e non si mescolano", async () => {
    await withOrganization("org-a", async () => {
      await withOrganization("org-b", async () => expect(await currentOrganizationId()).toBe("org-b"));
      expect(await currentOrganizationId()).toBe("org-a");
    });
  });

  it("senza contesto chiede alla richiesta", async () => {
    vi.mocked(requestOrganizationId).mockResolvedValueOnce("org-req");
    expect(await currentOrganizationIdOrNull()).toBe("org-req");
    expect(await currentOrganizationIdOrNull()).toBeNull();
  });

  it("senza contesto né richiesta: MissingOrganizationError", async () => {
    await expect(currentOrganizationId()).rejects.toBeInstanceOf(MissingOrganizationError);
  });
});
