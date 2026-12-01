import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  insertMany: vi.fn(),
  listOwnerUserIds: vi.fn(),
  listMemberUserIds: vi.fn(),
  findMailRecipients: vi.fn(),
  findOrganizationName: vi.fn(),
  enqueueMail: vi.fn(),
}));
vi.mock("@/lib/collab/publish", () => ({ publishTopic: vi.fn(), userTopic: (id: string) => `user:${id}` }));
vi.mock("@/lib/organization-context", () => ({ withOrganization: (_org: string, fn: () => unknown) => fn() }));
vi.mock("@/modules/notifications/notification.repository", () => ({ insertMany: m.insertMany }));
vi.mock("./subscription.repository", () => ({ listOwnerUserIds: m.listOwnerUserIds, listMemberUserIds: m.listMemberUserIds }));
vi.mock("@/modules/mailer/mail-recipients", () => ({
  findMailRecipients: m.findMailRecipients,
  findOrganizationName: m.findOrganizationName,
}));
vi.mock("@/modules/mailer/mail-queue", () => ({ enqueueMail: m.enqueueMail }));

import { announceSubscriptionWarning } from "./subscription.notify";

const people = [
  { id: "o1", name: "Anna", email: "anna@azienda.it" },
  { id: "o2", name: "Luca", email: "luca@azienda.it" },
];

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  m.listOwnerUserIds.mockReset().mockResolvedValue(["o1", "o2"]);
  m.listMemberUserIds.mockReset().mockResolvedValue(["o2"]);
  m.insertMany.mockReset().mockResolvedValue(["o1", "o2"]);
  m.findMailRecipients.mockReset().mockImplementation(async (ids: string[]) => people.filter((p) => ids.includes(p.id)));
  m.findOrganizationName.mockReset().mockResolvedValue("Rossi Srl");
  m.enqueueMail.mockReset();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("announceSubscriptionWarning: email", () => {
  it("una email per ciascun owner con la notifica nuova, col link delle Impostazioni", async () => {
    await announceSubscriptionWarning({ organizationId: "org1", daysLeft: 3, kind: "trial" });
    expect(m.enqueueMail).toHaveBeenCalledTimes(2);
    const mails = m.enqueueMail.mock.calls.map((c) => c[0]);
    expect(mails.map((x) => x.to)).toEqual(["anna@azienda.it", "luca@azienda.it"]);
    expect(mails[0].subject).toContain("Rossi Srl");
    expect(mails[0].text).toContain("https://app.example.test/dashboard/impostazioni");
  });

  it("solo chi ha avuto la riga nuova: la dedup della notifica e' la dedup dell'email", async () => {
    m.insertMany.mockResolvedValue(["o2"]);
    await announceSubscriptionWarning({ organizationId: "org1", daysLeft: 3, kind: "trial" });
    expect(m.enqueueMail.mock.calls.map((c) => c[0].to)).toEqual(["luca@azienda.it"]);
  });

  it("secondo giro con la stessa soglia (nessuna riga nuova): nessuna email", async () => {
    m.insertMany.mockResolvedValue([]);
    await announceSubscriptionWarning({ organizationId: "org1", daysLeft: 3, kind: "trial" });
    expect(m.enqueueMail).not.toHaveBeenCalled();
  });

  it("cancellazione dei dati: l'email porta alla pagina di blocco", async () => {
    await announceSubscriptionWarning({ organizationId: "org1", daysLeft: 1, kind: "deletion" });
    expect(m.enqueueMail.mock.calls[0]![0].text).toContain("https://app.example.test/bloccato");
  });

  it("audience members: avviso di cancellazione ai membri, non agli owner", async () => {
    m.insertMany.mockResolvedValue(["o2"]);
    await announceSubscriptionWarning({ organizationId: "org1", daysLeft: 3, kind: "deletion", audience: "members" });
    expect(m.listOwnerUserIds).not.toHaveBeenCalled();
    expect(m.insertMany.mock.calls[0]![0].map((x: { userId: string }) => x.userId)).toEqual(["o2"]);
    expect(m.enqueueMail.mock.calls.map((c) => c[0].to)).toEqual(["luca@azienda.it"]);
    const mail = m.enqueueMail.mock.calls[0]![0];
    expect(mail.text).toContain("Scarica i tuoi dati personali");
    expect(mail.text).toContain("lasciare l'azienda");
    expect(mail.text).toContain("https://app.example.test/bloccato");
    expect(mail.text).not.toMatch(/piano|Esporta/i);
    const row = m.insertMany.mock.calls[0]![0][0];
    expect(row.snippet).toContain("Scarica i tuoi dati personali");
    expect(`${row.title} ${row.snippet}`).not.toMatch(/piano|esporta/i);
  });

  it("audience members per la fine prova: niente", async () => {
    await announceSubscriptionWarning({ organizationId: "org1", daysLeft: 3, kind: "trial", audience: "members" });
    expect(m.insertMany).not.toHaveBeenCalled();
    expect(m.enqueueMail).not.toHaveBeenCalled();
  });

  it("senza APP_URL: niente email, la notifica c'e'", async () => {
    vi.stubEnv("APP_URL", "");
    await announceSubscriptionWarning({ organizationId: "org1", daysLeft: 7, kind: "trial" });
    expect(m.insertMany).toHaveBeenCalledTimes(1);
    expect(m.enqueueMail).not.toHaveBeenCalled();
  });

  it("se la preparazione dell'email lancia, l'avviso non lancia", async () => {
    m.findOrganizationName.mockRejectedValue(new Error("db giu'"));
    await expect(announceSubscriptionWarning({ organizationId: "org1", daysLeft: 7, kind: "trial" })).resolves.toBe(false);
  });
});
