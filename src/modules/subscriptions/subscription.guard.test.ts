import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./subscription.entitlements", () => ({ getEntitlements: vi.fn() }));
vi.mock("@/modules/imports/import.repository", () => ({ hasRunningImport: vi.fn(async () => false) }));
vi.mock("@/modules/org-deletion/org-deletion.repository", () => ({ getDeletion: vi.fn() }));

import { withWriteExemption } from "@/lib/organization-context";
import { OrganizationLockedError } from "@/lib/errors";
import { hasRunningImport } from "@/modules/imports/import.repository";
import { getDeletion } from "@/modules/org-deletion/org-deletion.repository";
import { getEntitlements } from "./subscription.entitlements";
import { assertOrganizationWritable } from "./subscription.guard";
import { WRITE_EXEMPT_MODELS } from "./subscription.exempt";

const entitlements = (state: string, writable = state === "trial" || state === "active") =>
  vi.mocked(getEntitlements).mockResolvedValue({ state, writable, lockedSince: new Date("2026-10-01") } as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(hasRunningImport).mockResolvedValue(false);
});

describe("assertOrganizationWritable", () => {
  it("trial e active passano", async () => {
    entitlements("trial");
    await expect(assertOrganizationWritable("o")).resolves.toBeUndefined();
    entitlements("active");
    await expect(assertOrganizationWritable("o")).resolves.toBeUndefined();
  });

  it("locked, suspended e deleting lanciano con il loro codice", async () => {
    for (const [state, code] of [
      ["locked", "ORGANIZATION_LOCKED"],
      ["suspended", "ORGANIZATION_SUSPENDED"],
      ["deleting", "ORGANIZATION_DELETING"],
    ] as const) {
      entitlements(state);
      await expect(assertOrganizationWritable("o")).rejects.toMatchObject({ code });
    }
    entitlements("locked");
    await expect(assertOrganizationWritable("o")).rejects.toBeInstanceOf(OrganizationLockedError);
  });

  it("l'eccezione exports vale per locked e suspended", async () => {
    entitlements("locked");
    await expect(withWriteExemption("exports", () => assertOrganizationWritable("o"))).resolves.toBeUndefined();
    entitlements("suspended");
    await expect(withWriteExemption("exports", () => assertOrganizationWritable("o"))).resolves.toBeUndefined();
    expect(getDeletion).not.toHaveBeenCalled();
  });

  it("in deleting l'eccezione exports vale solo prima della Partenza (startedAt letto dalla riga, non dalla cache)", async () => {
    entitlements("deleting");
    const run = () => withWriteExemption("exports", () => assertOrganizationWritable("o"));
    vi.mocked(getDeletion).mockResolvedValue({ startedAt: null, state: "scheduled" } as never);
    await expect(run()).resolves.toBeUndefined();
    expect(getDeletion).toHaveBeenCalledWith("o");
    vi.mocked(getDeletion).mockResolvedValue({ startedAt: new Date(), state: "running" } as never);
    await expect(run()).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
    vi.mocked(getDeletion).mockResolvedValue(null as never);
    await expect(run()).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
    // Senza l'eccezione, deleting rifiuta sempre e non legge la riga.
    vi.mocked(getDeletion).mockClear();
    await expect(assertOrganizationWritable("o")).rejects.toMatchObject({ code: "ORGANIZATION_DELETING" });
    expect(getDeletion).not.toHaveBeenCalled();
  });

  it("l'eccezione system (creazione di default) passa con ogni stato", async () => {
    for (const state of ["locked", "suspended", "deleting"]) {
      entitlements(state);
      await expect(withWriteExemption("system", () => assertOrganizationWritable("o"))).resolves.toBeUndefined();
    }
  });

  it("con un'importazione running un'azienda scrivibile rifiuta, tranne dentro l'eccezione import", async () => {
    vi.mocked(hasRunningImport).mockResolvedValue(true);
    entitlements("active");
    await expect(assertOrganizationWritable("o")).rejects.toMatchObject({ code: "ORGANIZATION_IMPORTING", httpStatus: 409 });
    await expect(withWriteExemption("exports", () => assertOrganizationWritable("o"))).rejects.toMatchObject({ code: "ORGANIZATION_IMPORTING" });
    await expect(withWriteExemption("import", () => assertOrganizationWritable("o"))).resolves.toBeUndefined();
    expect(hasRunningImport).toHaveBeenCalledWith("o");
  });

  it("l'eccezione import non apre locked, suspended e deleting", async () => {
    for (const state of ["locked", "suspended", "deleting"]) {
      entitlements(state);
      await expect(withWriteExemption("import", () => assertOrganizationWritable("o"))).rejects.toBeInstanceOf(OrganizationLockedError);
    }
  });

  it("i modelli sempre scrivibili sono quelli del piano", () => {
    expect([...WRITE_EXEMPT_MODELS].sort()).toEqual(["AuditLog", "ExportJob", "ImportJob", "Notification"]);
  });
});
