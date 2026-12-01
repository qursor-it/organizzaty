import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  enqueueMail: vi.fn(),
  owners: vi.fn(),
  members: vi.fn(),
  orgName: vi.fn(),
  getDeletion: vi.fn(),
  updateDeletion: vi.fn(),
  settings: vi.fn(),
}));
vi.mock("@/modules/mailer/mail-queue", () => ({ enqueueMail: m.enqueueMail }));
vi.mock("@/modules/mailer/mail-recipients", () => ({
  findOwnerRecipients: m.owners,
  findMemberRecipients: m.members,
  findOrganizationName: m.orgName,
}));
vi.mock("./org-deletion.repository", () => ({
  getDeletion: m.getDeletion,
  updateDeletion: m.updateDeletion,
  getDeletionSettings: m.settings,
}));

import { notifyDeletionFinished, notifyDeletionRequested, notifyDeletionStarted } from "./org-deletion.notify";

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  for (const f of Object.values(m)) f.mockReset();
  m.owners.mockResolvedValue([{ id: "o", name: "Anna", email: "anna@x.it" }]);
  m.members.mockResolvedValue([{ id: "m", name: "Luca", email: "luca@x.it" }]);
  m.orgName.mockResolvedValue("Rossi Srl");
  m.settings.mockResolvedValue({ graceDays: 30, runEnabled: true });
  m.getDeletion.mockResolvedValue({ progress: {} });
});

describe("email della cancellazione", () => {
  it("la richiesta va a owner e membri, con la data", async () => {
    await notifyDeletionRequested({ organizationId: "org1", scheduledFor: new Date("2026-11-20T10:00:00Z"), origin: "owner" });
    expect(m.enqueueMail.mock.calls.map((c) => c[0].to)).toEqual(["anna@x.it", "luca@x.it"]);
    expect(m.enqueueMail.mock.calls[1]![0].text).toContain("20 novembre 2026");
  });

  it("con l'esecuzione spenta la data non si cita", async () => {
    m.settings.mockResolvedValue({ graceDays: 30, runEnabled: false });
    await notifyDeletionRequested({ organizationId: "org1", scheduledFor: new Date("2026-11-20T10:00:00Z"), origin: "owner" });
    expect(m.enqueueMail.mock.calls[0]![0].text).not.toContain("2026");
  });

  it("l'inizio e' idempotente: la marca impedisce il secondo invio", async () => {
    await notifyDeletionStarted({ organizationId: "org1" });
    expect(m.enqueueMail).toHaveBeenCalledTimes(2);
    expect(m.updateDeletion).toHaveBeenCalledWith("org1", { progress: { startedMailed: true } });
    m.enqueueMail.mockReset();
    m.getDeletion.mockResolvedValue({ progress: { startedMailed: true } });
    await notifyDeletionStarted({ organizationId: "org1" });
    expect(m.enqueueMail).not.toHaveBeenCalled();
  });

  it("la fine usa i destinatari ricevuti e non lancia", async () => {
    await notifyDeletionFinished({ organizationId: "org1", recipients: [{ email: "a@x.it", name: "A" }] });
    expect(m.enqueueMail.mock.calls.map((c) => c[0].to)).toEqual(["a@x.it"]);
    m.owners.mockRejectedValue(new Error("db"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyDeletionRequested({ organizationId: "org1", scheduledFor: new Date(), origin: "owner" })).resolves.toBeUndefined();
  });
});
