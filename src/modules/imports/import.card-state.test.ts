import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/lib/storage", () => ({ createStorageProvider: () => ({}), organizationKeyPrefix: (id: string) => `org/${id}/` }));
vi.mock("./import.job", () => ({ runImportJob: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/organization-context", () => ({ currentOrganizationId: vi.fn().mockResolvedValue("org-a") }));
vi.mock("@/modules/audit/audit.service", () => ({ auditActor: vi.fn(), writeAuditLog: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.repository", () => ({ findPlatformSettings: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({ getEntitlements: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.storage", () => ({ getStorageUsedBytes: vi.fn() }));
vi.mock("./import.empty", () => ({ assertOrganizationEmpty: vi.fn() }));
vi.mock("./import.repository", () => ({ findLatest: vi.fn() }));

import { findPlatformSettings } from "@/modules/subscriptions/subscription.repository";
import { assertOrganizationEmpty } from "./import.empty";
import * as repo from "./import.repository";
import { getImportCardState } from "./import.service";
import { ImportError } from "./import.types";

const owner = { id: "u1", role: "owner", isActive: true, via: "ui" } as AuthUser;
const member = { id: "u2", role: "member", isActive: true, via: "ui" } as AuthUser;
const row = (status: string) => ({ id: "j1", status, phase: null, archiveSize: null, error: null }) as never;

beforeEach(() => {
  vi.mocked(findPlatformSettings).mockResolvedValue({ importEnabled: true } as never);
  vi.mocked(repo.findLatest).mockResolvedValue(null);
  vi.mocked(assertOrganizationEmpty).mockReset().mockResolvedValue(undefined);
});

describe("getImportCardState", () => {
  it("owner, interruttore acceso, azienda vuota: visibile con il tetto", async () => {
    const state = await getImportCardState(owner);
    expect(state?.latestJob).toBeNull();
    expect(state?.maxBytes).toBeGreaterThan(0);
  });

  it("member: nascosta", async () => {
    expect(await getImportCardState(member)).toBeNull();
  });

  it("interruttore spento: nascosta", async () => {
    vi.mocked(findPlatformSettings).mockResolvedValue({ importEnabled: false } as never);
    expect(await getImportCardState(owner)).toBeNull();
  });

  it("azienda non vuota: nascosta, ma un job fallito o in corso resta visibile", async () => {
    vi.mocked(assertOrganizationEmpty).mockRejectedValue(new ImportError("organization-not-empty", "x"));
    expect(await getImportCardState(owner)).toBeNull();
    vi.mocked(repo.findLatest).mockResolvedValue(row("done"));
    expect(await getImportCardState(owner)).toBeNull();
    vi.mocked(repo.findLatest).mockResolvedValue(row("failed"));
    expect((await getImportCardState(owner))?.latestJob?.status).toBe("failed");
    vi.mocked(repo.findLatest).mockResolvedValue(row("running"));
    expect((await getImportCardState(owner))?.latestJob?.status).toBe("running");
  });

  it("altri errori del controllo di vuoto (storage giu'): scheda nascosta e log", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(assertOrganizationEmpty).mockRejectedValue(new Error("boom"));
    expect(await getImportCardState(owner)).toBeNull();
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("[import]"), expect.any(Error));
    spy.mockRestore();
  });
});
