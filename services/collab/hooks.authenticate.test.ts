import { beforeEach, describe, expect, it, vi } from "vitest";

/** onAuthenticate con l'azienda bloccata: connessione rifiutata prima di toccare il database. */
const prismaMock = vi.hoisted(() => ({ note: { findUnique: vi.fn() } }));
vi.mock("./prisma", () => ({ prisma: prismaMock, platformDb: {}, transaction: vi.fn() }));
vi.mock("./auth", () => ({
  resolveAuthUserFromTicket: vi.fn(async () => ({
    id: "u1", role: "owner", isActive: true, moduleAccess: {}, name: "U", isServiceAccount: false, organizationId: "org-a",
  })),
}));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({ getEntitlements: vi.fn() }));

import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";

const { onAuthenticate } = await import("./hooks");
const payload = () =>
  ({ documentName: "note:cmudtvqtf0000p4twinbaqyz5", token: "t", connectionConfig: {} }) as unknown as Parameters<typeof onAuthenticate>[0];

beforeEach(() => vi.clearAllMocks());

describe("onAuthenticate", () => {
  it("azienda bloccata: rifiuta, con il messaggio del documento assente, senza leggere il database", async () => {
    for (const state of ["locked", "suspended", "deleting"]) {
      vi.mocked(getEntitlements).mockResolvedValue({ writable: false, state } as never);
      await expect(onAuthenticate(payload())).rejects.toThrow(/Entità non trovata per il documento collaborativo/);
    }
    expect(prismaMock.note.findUnique).not.toHaveBeenCalled();
  });

  it("azienda attiva: arriva alla lettura del documento come prima", async () => {
    vi.mocked(getEntitlements).mockResolvedValue({ writable: true, state: "active" } as never);
    prismaMock.note.findUnique.mockResolvedValue(null);
    await expect(onAuthenticate(payload())).rejects.toThrow(/Entità non trovata/);
    expect(prismaMock.note.findUnique).toHaveBeenCalledTimes(1);
  });
});

describe("onAuthenticate – tipo della nota", () => {
  const ID = "cmudtvqtf0000p4twinbaqyz5";
  const open = (entity: string, type: string) => {
    vi.mocked(getEntitlements).mockResolvedValue({ writable: true, state: "active" } as never);
    prismaMock.note.findUnique.mockResolvedValue({
      deletedAt: null,
      organizationId: "org-a",
      type,
      authorId: "u1",
      isPublic: true,
      allowedViewerIds: [],
    });
    return onAuthenticate({ documentName: `${entity}:${ID}`, token: "t", connectionConfig: {} } as never);
  };

  // Un foglio aperto come testo verrebbe proiettato in HTML sopra il suo JSON.
  it.each([
    ["note", "SHEET"],
    ["canvas", "SHEET"],
    ["sheet", "TEXT"],
    ["sheet", "CANVAS"],
  ])("documento %s su una nota %s: rifiutato", async (entity, type) => {
    await expect(open(entity, type)).rejects.toThrow(/Tipo nota\/docName mismatch/);
  });

  it("documento sheet su una nota SHEET: supera il controllo del tipo", async () => {
    const outcome = await open("sheet", "SHEET").catch((error: unknown) => error);
    expect(String(outcome)).not.toMatch(/mismatch/);
  });
});
