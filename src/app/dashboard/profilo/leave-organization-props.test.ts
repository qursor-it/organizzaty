import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getDeletion = vi.fn();
const summary = vi.fn();
const bytes = vi.fn();
vi.mock("@/lib/auth/second-factor", () => ({ requiredSecondFactor: () => Promise.resolve("verify") }));
vi.mock("@/modules/org-deletion/org-deletion.repository", () => ({
  getDeletion: (id: string) => getDeletion(id),
  userHasPassword: () => Promise.resolve(false),
}));
vi.mock("@/modules/member-exit/member-exit.service", () => ({ getMemberExitSummary: () => summary() }));
vi.mock("@/modules/member-exit/member-exit.export", () => ({ ATTACHMENT_CAP_BYTES: 100 * 1024 * 1024, memberExportAttachmentBytes: () => bytes() }));

import { leaveOrganizationCardProps } from "./leave-organization-props";

const ATTACHMENT_CAP_BYTES = 100 * 1024 * 1024;
const counts = { personalRecords: 1, privateNotes: 2, personalEmails: 3, draftQuotesAsIssuer: 4, assignedTasks: 5 };
const member = { id: "u2", organizationId: "org1", role: "member", via: "ui", isServiceAccount: false } as never;

beforeEach(() => {
  getDeletion.mockResolvedValue(null);
  summary.mockResolvedValue({ blockers: [], counts });
  bytes.mockResolvedValue(0);
});
afterEach(() => vi.clearAllMocks());

describe("leaveOrganizationCardProps", () => {
  it("membro: riepilogo, campi di conferma e ritorno", async () => {
    expect(await leaveOrganizationCardProps(member, "/x#y")).toEqual({
      counts,
      lastOwner: false,
      keepsAccount: false,
      attachmentsOverCap: false,
      hasPassword: false,
      needsCode: true,
      returnTo: "/x#y",
    });
  });

  it("allegati oltre 100 MB: avviso", async () => {
    bytes.mockResolvedValue(ATTACHMENT_CAP_BYTES + 1);
    expect((await leaveOrganizationCardProps(member, "/x"))?.attachmentsOverCap).toBe(true);
  });

  it("l'ultimo owner vede il blocco", async () => {
    summary.mockResolvedValue({ blockers: ["last_owner"], counts });
    expect((await leaveOrganizationCardProps(member, "/x"))?.lastOwner).toBe(true);
    summary.mockResolvedValue({ blockers: [], hasOtherMembership: true, counts });
    expect((await leaveOrganizationCardProps(member, "/x"))?.keepsAccount).toBe(true);
  });

  it("niente scheda: token, account macchina, amministratore, dopo la Partenza", async () => {
    expect(await leaveOrganizationCardProps({ ...(member as object), via: "token" } as never, "/x")).toBeNull();
    expect(await leaveOrganizationCardProps({ ...(member as object), isServiceAccount: true } as never, "/x")).toBeNull();
    summary.mockResolvedValue({ blockers: ["platform_admin"], counts });
    expect(await leaveOrganizationCardProps(member, "/x")).toBeNull();
    summary.mockResolvedValue({ blockers: [], counts });
    getDeletion.mockResolvedValue({ startedAt: new Date() });
    expect(await leaveOrganizationCardProps(member, "/x")).toBeNull();
  });
  it("se il calcolo lancia: niente scheda e un log, la pagina resta su", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    summary.mockRejectedValue(new Error("guasto"));
    expect(await leaveOrganizationCardProps(member, "/x")).toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
