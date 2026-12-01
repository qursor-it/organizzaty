import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportJob } from "@/generated/prisma/client";

const m = vi.hoisted(() => ({
  insertMany: vi.fn(),
  findMailRecipients: vi.fn(),
  enqueueMail: vi.fn(),
}));
vi.mock("@/lib/collab/publish", () => ({ publishTopic: vi.fn(), userTopic: (id: string) => `user:${id}` }));
vi.mock("@/lib/organization-context", () => ({ withOrganization: (_org: string, fn: () => unknown) => fn() }));
vi.mock("@/modules/notifications/notification.repository", () => ({ insertMany: m.insertMany }));
vi.mock("@/modules/mailer/mail-recipients", () => ({ findMailRecipients: m.findMailRecipients }));
vi.mock("@/modules/mailer/mail-queue", () => ({ enqueueMail: m.enqueueMail }));

import { announceExport } from "./export.notify";

const job = (over: Partial<ExportJob> = {}) =>
  ({
    id: "job1",
    organizationId: "org1",
    requestedById: "u1",
    exclusions: { total: 3, byClass: { A: 2, B: 1 }, byTable: {} },
    error: null,
    ...over,
  }) as unknown as ExportJob;

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://app.example.test");
  m.insertMany.mockReset().mockResolvedValue(["u1"]);
  m.findMailRecipients.mockReset().mockResolvedValue([{ id: "u1", name: "Mario Rossi", email: "mario@rossi.it" }]);
  m.enqueueMail.mockReset();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("announceExport: email", () => {
  it("archivio pronto: una email al richiedente con il link alla scheda, senza conteggi ne' link firmati", async () => {
    await announceExport(job(), "ready");
    expect(m.enqueueMail).toHaveBeenCalledTimes(1);
    const mail = m.enqueueMail.mock.calls[0]![0];
    expect(mail).toMatchObject({ kind: "export_ready", to: "mario@rossi.it" });
    expect(mail.text).toContain("https://app.example.test/dashboard/impostazioni#esportazione");
    expect(mail.text).not.toMatch(/X-Amz|Signature|token=/i);
    expect(mail.text + mail.html).not.toMatch(/esclus/i);
  });

  it("archivio fallito: email di fallimento, senza il testo dell'errore", async () => {
    await announceExport(job({ error: "dettaglio interno segreto" }), "failed");
    const mail = m.enqueueMail.mock.calls[0]![0];
    expect(mail.subject).toContain("non è riuscito");
    expect(mail.text + mail.html).not.toContain("segreto");
  });

  it("la notifica in-app resta com'e'", async () => {
    await announceExport(job(), "ready");
    expect(m.insertMany).toHaveBeenCalledWith([
      expect.objectContaining({ userId: "u1", type: "export_ready", url: "/dashboard/impostazioni#esportazione", entityId: "job1" }),
    ]);
  });

  it("richiedente disattivato (nessun destinatario): niente email e nessun errore", async () => {
    m.findMailRecipients.mockResolvedValue([]);
    await expect(announceExport(job(), "ready")).resolves.toBeUndefined();
    expect(m.enqueueMail).not.toHaveBeenCalled();
  });

  it("notifica gia' presente (deduplicata): niente seconda email", async () => {
    m.insertMany.mockResolvedValue([]);
    await announceExport(job(), "ready");
    expect(m.enqueueMail).not.toHaveBeenCalled();
  });

  it("senza APP_URL: niente email, una riga di log", async () => {
    vi.stubEnv("APP_URL", "");
    await announceExport(job(), "ready");
    expect(m.enqueueMail).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining("APP_URL"));
  });

  it("se la preparazione dell'email lancia, l'annuncio non lancia", async () => {
    m.findMailRecipients.mockRejectedValue(new Error("db giu'"));
    await expect(announceExport(job(), "ready")).resolves.toBeUndefined();
  });
});
