import { describe, it, expect, vi, beforeEach } from "vitest";
import { InvoiceStatus, Role } from "@/generated/prisma/client";
import {
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./invoice.repository");
vi.mock("@/modules/projects/project.service", () => ({ assertProjectOfClient: vi.fn() }));
vi.mock("@/modules/clients/client.repository");
vi.mock("@/modules/quotes/quote.repository");
vi.mock("@/modules/users/user.repository");
vi.mock("@/modules/settings/settings.repository");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
// $transaction esegue subito il callback passando il mock stesso come tx.
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});
vi.mock("@/modules/settings/settings.service", () => ({
  getSettings: vi.fn(() =>
    Promise.resolve({
      quoteDefaultTaxRate: 22,
      invoiceDefaultPaymentDueDays: 30,
      marcaDaBolloAmount: 2,
      defaultCurrency: "EUR",
    }),
  ),
}));

import * as invoiceRepo from "./invoice.repository";
import { recordAudit } from "@/modules/audit/audit.service";
import { assertProjectOfClient } from "@/modules/projects/project.service";
import * as clientRepo from "@/modules/clients/client.repository";
import * as quoteRepo from "@/modules/quotes/quote.repository";
import { getSettings } from "@/modules/settings/settings.service";
import * as settingsRepo from "@/modules/settings/settings.repository";
import * as userRepo from "@/modules/users/user.repository";
import { createInvoice as createInvoiceFixture } from "@/tests/factories";
import {
  archiveInvoice,
  changeInvoiceStatus,
  createInvoice,
  createInvoiceFromQuote,
  duplicateInvoice,
  getInvoice,
  getInvoicesSummary,
  getIssuedOrPaidTotal,
  INVOICE_TRANSITIONS,
  linkQuoteToInvoice,
  listInvoices,
  updateInvoice,
} from "./invoice.service";
import type { InvoiceWithLines, PaginatedInvoices } from "./invoice.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

const DEFAULT_SETTINGS = {
  quoteDefaultTaxRate: 22,
  invoiceDefaultPaymentDueDays: 30,
  marcaDaBolloAmount: 2,
  defaultCurrency: "EUR",
  companyTaxRegime: "ordinario",
  companyContributoPrevidenzialeRate: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSettings).mockResolvedValue(DEFAULT_SETTINGS as never);
  vi.mocked(settingsRepo.read).mockResolvedValue(DEFAULT_SETTINGS as never);
  vi.mocked(settingsRepo.lockInvoicingMode).mockResolvedValue("professionista");
  vi.mocked(userRepo.findById).mockResolvedValue({ id: "o1" } as never);
  vi.mocked(userRepo.reserveInvoiceSequence).mockResolvedValue({ prefix: "MR", year: 2025, sequence: 1 });
  vi.mocked(clientRepo.exists).mockResolvedValue(true);
  vi.mocked(invoiceRepo.create).mockImplementation(
    async (data) => ({ id: "i1", ...data, lines: [] }) as unknown as InvoiceWithLines,
  );
});

describe("createInvoice", () => {
  it("member non può creare", async () => {
    await expect(
      createInvoice(member, { clientId: "c1", lines: [{ title: "X", quantity: 1, unitPrice: 100 }] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner crea con numero per-utente e totali", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    await createInvoice(owner, {
      clientId: "c1",
      lines: [{ title: "Sviluppo", quantity: 2, unitPrice: 100 }],
    });
    const arg = vi.mocked(invoiceRepo.create).mock.calls[0][0];
    expect(arg.number).toBe("MR-2025-001");
    expect(arg.subtotalAmount).toBe(200);
    expect(arg.taxAmount).toBe(44); // ordinario default 22%
  });

  // z.coerce.boolean() tratterebbe la stringa "false" (come inviata dal
  // form quando la checkbox è deselezionata) come true: regressione.
  it("marcaDaBolloApplied: stringa 'false' dal form resta false", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    await createInvoice(owner, {
      clientId: "c1",
      lines: [{ title: "Sviluppo", quantity: 1, unitPrice: 100 }],
      marcaDaBolloApplied: "false",
    });
    const arg = vi.mocked(invoiceRepo.create).mock.calls[0][0];
    expect(arg.marcaDaBolloApplied).toBe(false);
  });

  it("marcaDaBolloApplied: stringa 'true' dal form diventa true", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    await createInvoice(owner, {
      clientId: "c1",
      lines: [{ title: "Sviluppo", quantity: 1, unitPrice: 100 }],
      marcaDaBolloApplied: "true",
    });
    const arg = vi.mocked(invoiceRepo.create).mock.calls[0][0];
    expect(arg.marcaDaBolloApplied).toBe(true);
  });
});

describe("createInvoiceFromQuote", () => {
  it("rifiuta se il preventivo non è accepted", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: "draft",
    } as never);
    await expect(createInvoiceFromQuote(owner, "q1")).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("copia righe e totali dal preventivo accettato", async () => {
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: "accepted",
      clientId: "c1",
      projectId: null,
      issuedByUserId: "o1",
      number: "PRV-2025-001",
      currency: "EUR",
      subtotalAmount: 200,
      discountAmount: 0,
      issuerTaxRegime: "ordinario",
      contributoPrevidenzialeRate: 0,
      contributoPrevidenzialeAmount: 0,
      taxRate: 22,
      taxAmount: 44,
      marcaDaBolloApplied: false,
      marcaDaBolloAmount: 0,
      totalAmount: 244,
      lines: [
        {
          title: "Sviluppo",
          description: null,
          quantity: 2,
          unitPrice: 100,
          taxRate: 0,
          discountAmount: 0,
          lineTotal: 200,
        },
      ],
    } as never);

    await createInvoiceFromQuote(owner, "q1");
    const arg = vi.mocked(invoiceRepo.create).mock.calls[0][0];
    expect(arg.quoteId).toBe("q1");
    expect(arg.totalAmount).toBe(244);
    expect(arg.lines).toHaveLength(1);
    // Il preventivo viene marcato "invoiced" ed esce dai preventivi aperti,
    // dentro la stessa transazione della create fattura.
    expect(quoteRepo.changeStatus).toHaveBeenCalledWith(
      "q1",
      "invoiced",
      {},
      owner.id,
      "accepted",
      expect.anything(),
    );
  });
});

describe("duplicateInvoice", () => {
  it("member non può duplicare", async () => {
    await expect(duplicateInvoice(member, "i1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("fattura non trovata", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(null);
    await expect(duplicateInvoice(owner, "i1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("copia cliente/progetto/valuta/righe, ricalcola i totali e non porta numero, preventivo o incassato dell'originale", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      clientId: "c1",
      projectId: "p1",
      quoteId: "q1",
      issuedByUserId: "o1",
      number: "MR-2025-005",
      status: "paid",
      currency: "EUR",
      notes: "Nota originale",
      issuerTaxRegime: "ordinario",
      contributoPrevidenzialeRate: 0,
      taxRate: 22,
      discountAmount: 0,
      marcaDaBolloApplied: false,
      marcaDaBolloAmount: 0,
      paidAmount: 244,
      lines: [
        {
          title: "Sviluppo",
          description: null,
          quantity: 2,
          unitPrice: 100,
          taxRate: 0,
          discountAmount: 0,
          lineTotal: 200,
        },
      ],
    } as unknown as InvoiceWithLines);

    await duplicateInvoice(owner, "i1");

    const arg = vi.mocked(invoiceRepo.create).mock.calls[0][0];
    expect(arg.clientId).toBe("c1");
    expect(arg.projectId).toBe("p1");
    expect(arg.currency).toBe("EUR");
    expect(arg.notes).toBe("Nota originale");
    expect(arg.quoteId).toBeUndefined();
    expect(arg.number).toBe("MR-2025-001"); // nuovo numero riservato, non quello dell'originale
    expect(arg.lines).toHaveLength(1);
    expect(arg.subtotalAmount).toBe(200);
    expect(arg.taxAmount).toBe(44); // ricalcolato dalle righe (ordinario 22%), non copiato
    expect("paidAmount" in arg).toBe(false);

    expect(invoiceRepo.create).toHaveBeenCalledWith(
      expect.anything(),
      owner.id,
      expect.anything(),
    );
  });

  it("scrive l'audit invoice.duplicated con l'id dell'originale nei metadati", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      clientId: "c1",
      issuedByUserId: "o1",
      currency: "EUR",
      issuerTaxRegime: "ordinario",
      contributoPrevidenzialeRate: 0,
      taxRate: 22,
      discountAmount: 0,
      marcaDaBolloApplied: false,
      marcaDaBolloAmount: 0,
      lines: [],
    } as unknown as InvoiceWithLines);

    await duplicateInvoice(owner, "i1");

    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: owner.id,
        action: "invoice.duplicated",
        entityType: "Invoice",
        after: expect.objectContaining({ sourceId: "i1" }),
      }),
      expect.anything(),
    );
  });
});

describe("linkQuoteToInvoice", () => {
  it("member non può collegare", async () => {
    await expect(linkQuoteToInvoice(member, "i1", "q1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("fattura non trovata", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(null);
    await expect(linkQuoteToInvoice(owner, "i1", "q1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("fattura già collegata a un preventivo → Conflict", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      quoteId: "q0",
    } as InvoiceWithLines);
    await expect(linkQuoteToInvoice(owner, "i1", "q1")).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("preventivo non trovato", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      quoteId: null,
    } as InvoiceWithLines);
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(linkQuoteToInvoice(owner, "i1", "q1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("preventivo non accettato → Conflict", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      quoteId: null,
    } as InvoiceWithLines);
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: "draft",
    } as never);
    await expect(linkQuoteToInvoice(owner, "i1", "q1")).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("collega il preventivo e lo marca fatturato, dentro la stessa transazione", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      quoteId: null,
    } as InvoiceWithLines);
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      number: "PRV-2025-001",
      clientId: "c1",
      status: "accepted",
    } as never);
    vi.mocked(invoiceRepo.linkQuote).mockResolvedValue({} as never);
    vi.mocked(quoteRepo.changeStatus).mockResolvedValue({} as never);

    await linkQuoteToInvoice(owner, "i1", "q1");

    expect(invoiceRepo.linkQuote).toHaveBeenCalledWith(
      "i1",
      "q1",
      owner.id,
      expect.anything(),
    );
    expect(quoteRepo.changeStatus).toHaveBeenCalledWith(
      "q1",
      "invoiced",
      {},
      owner.id,
      "accepted",
      expect.anything(),
    );
  });
});

describe("changeInvoiceStatus", () => {
  it("stesso stato: no-op consentito", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      status: InvoiceStatus.issued,
    } as InvoiceWithLines);
    vi.mocked(invoiceRepo.changeStatus).mockResolvedValue({} as never);
    await expect(
      changeInvoiceStatus(owner, "i1", { status: "issued" }),
    ).resolves.toBeDefined();
  });

  it("stato cambiato da un altro utente nel frattempo → Conflict (repository count 0)", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      status: InvoiceStatus.draft,
    } as InvoiceWithLines);
    vi.mocked(invoiceRepo.changeStatus).mockRejectedValue(
      new ConflictError("Stato cambiato da un altro utente, ricarica la pagina"),
    );
    await expect(
      changeInvoiceStatus(owner, "i1", { status: "issued" }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  // La regola di business è la MAPPA: la si fissa con l'atteso scritto a
  // mano. (La vecchia matrice N×N derivava l'atteso dalla stessa costante
  // sotto test: una modifica sbagliata alla mappa passava inosservata.)
  it("la mappa delle transizioni è quella concordata (snapshot)", () => {
    expect(INVOICE_TRANSITIONS).toEqual({
      draft: ["issued", "cancelled"],
      issued: ["draft", "paid", "cancelled"],
      partially_paid: ["issued", "paid", "cancelled"],
      paid: ["issued"],
      overdue: ["issued", "paid", "cancelled"],
      cancelled: ["draft"],
    });
  });

  // Che il service CONSULTI la mappa lo dimostrano pochi campioni nei due
  // versi; la matrice completa la protegge lo snapshot qui sopra.
  it.each([
    ["draft", "issued", "ammessa"],
    ["paid", "issued", "ammessa"], // riapertura di uno stato quasi-terminale
    ["draft", "paid", "vietata"], // salto di passaggio
    ["issued", "partially_paid", "vietata"], // stato raggiungibile solo dai pagamenti
    ["cancelled", "paid", "vietata"], // dall'annullata si torna solo a draft
  ] as const)("da %s a %s: %s", async (from, to, esito) => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      status: from,
    } as InvoiceWithLines);
    vi.mocked(invoiceRepo.changeStatus).mockResolvedValue({} as never);
    const promise = changeInvoiceStatus(owner, "i1", { status: to });
    if (esito === "ammessa") {
      await expect(promise).resolves.toBeDefined();
    } else {
      await expect(promise).rejects.toBeInstanceOf(InvalidStateTransitionError);
    }
  });

  it("annullando una fattura collegata a un preventivo 'invoiced', lo riporta ad 'accepted'", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      status: InvoiceStatus.issued,
      quoteId: "q1",
    } as InvoiceWithLines);
    vi.mocked(invoiceRepo.changeStatus).mockResolvedValue({} as never);
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      number: "PRV-2025-001",
      clientId: "c1",
      status: "invoiced",
    } as never);
    vi.mocked(quoteRepo.changeStatus).mockResolvedValue({} as never);

    await changeInvoiceStatus(owner, "i1", { status: "cancelled" });

    expect(quoteRepo.changeStatus).toHaveBeenCalledWith(
      "q1",
      "accepted",
      {},
      owner.id,
      "invoiced",
      expect.anything(),
    );
  });

  it("annullando una fattura il cui preventivo non è (più) 'invoiced', non lo tocca", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      status: InvoiceStatus.issued,
      quoteId: "q1",
    } as InvoiceWithLines);
    vi.mocked(invoiceRepo.changeStatus).mockResolvedValue({} as never);
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      status: "accepted",
    } as never);

    await changeInvoiceStatus(owner, "i1", { status: "cancelled" });

    expect(quoteRepo.changeStatus).not.toHaveBeenCalled();
  });
});

describe("archiveInvoice", () => {
  it("annullando (soft delete) una fattura collegata a un preventivo 'invoiced', lo riporta ad 'accepted'", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      status: InvoiceStatus.issued,
      quoteId: "q1",
    } as InvoiceWithLines);
    vi.mocked(invoiceRepo.softDelete).mockResolvedValue({} as never);
    vi.mocked(quoteRepo.findById).mockResolvedValue({
      id: "q1",
      number: "PRV-2025-001",
      clientId: "c1",
      status: "invoiced",
    } as never);
    vi.mocked(quoteRepo.changeStatus).mockResolvedValue({} as never);

    await archiveInvoice(owner, "i1");

    expect(invoiceRepo.softDelete).toHaveBeenCalledWith("i1", owner.id, expect.anything());
    expect(quoteRepo.changeStatus).toHaveBeenCalledWith(
      "q1",
      "accepted",
      {},
      owner.id,
      "invoiced",
      expect.anything(),
    );
  });

  it("fattura senza preventivo collegato: nessun tocco al modulo preventivi", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      status: InvoiceStatus.issued,
      quoteId: null,
    } as InvoiceWithLines);
    vi.mocked(invoiceRepo.softDelete).mockResolvedValue({} as never);

    await archiveInvoice(owner, "i1");

    expect(quoteRepo.findById).not.toHaveBeenCalled();
    expect(quoteRepo.changeStatus).not.toHaveBeenCalled();
  });
});

describe("updateInvoice", () => {
  it("inoltra expectedUpdatedAt al repository (concorrenza ottimistica)", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    vi.mocked(invoiceRepo.findById)
      .mockResolvedValueOnce({
        id: "i1",
        issuedByUserId: "o1",
        issueDate: new Date("2026-01-01"),
        dueDate: new Date("2026-02-01"),
      } as InvoiceWithLines)
      .mockResolvedValueOnce({ id: "i1" } as InvoiceWithLines);
    vi.mocked(invoiceRepo.replaceLinesAndUpdate).mockResolvedValue(undefined);
    const token = new Date("2026-01-01T10:00:00.000Z");

    await updateInvoice(owner, "i1", {
      clientId: "c1",
      lines: [{ title: "Sviluppo", quantity: 1, unitPrice: 100 }],
      expectedUpdatedAt: token.toISOString(),
    });

    expect(invoiceRepo.replaceLinesAndUpdate).toHaveBeenCalledWith(
      "i1",
      expect.anything(),
      owner.id,
      token,
    );
  });

  it("token di concorrenza ormai vecchio (repo in Conflict) → ConflictError", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "i1",
      issuedByUserId: "o1",
    } as InvoiceWithLines);
    vi.mocked(invoiceRepo.replaceLinesAndUpdate).mockRejectedValueOnce(
      new ConflictError("Fattura modificata da un altro utente: ricarica la pagina"),
    );

    await expect(
      updateInvoice(owner, "i1", {
        clientId: "c1",
        lines: [{ title: "Sviluppo", quantity: 1, unitPrice: 100 }],
        expectedUpdatedAt: new Date().toISOString(),
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("getInvoicesSummary", () => {
  it("member non può leggere il riepilogo", async () => {
    await expect(getInvoicesSummary(member, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("calcola dueAmount come totale meno incassato", async () => {
    vi.mocked(invoiceRepo.sumAmounts).mockResolvedValue({
      totalAmount: 1000,
      paidAmount: 400,
    });
    const summary = await getInvoicesSummary(owner, { search: "acme" });
    expect(summary).toEqual({ totalAmount: 1000, paidAmount: 400, dueAmount: 600 });
    expect(invoiceRepo.sumAmounts).toHaveBeenCalledWith(
      expect.objectContaining({ search: "acme" }),
    );
  });
});

describe("getIssuedOrPaidTotal", () => {
  it("member non può leggerlo", async () => {
    await expect(getIssuedOrPaidTotal(member)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("delega al repository la somma di fatture emesse o pagate (no bozze/annullate)", async () => {
    vi.mocked(invoiceRepo.sumIssuedOrPaidAmount).mockResolvedValue(1500);
    const total = await getIssuedOrPaidTotal(owner);
    expect(total).toBe(1500);
    expect(invoiceRepo.sumIssuedOrPaidAmount).toHaveBeenCalled();
  });
});

describe("listInvoices", () => {
  it("member non può listare", async () => {
    await expect(listInvoices(member, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("owner ottiene lista paginata", async () => {
    const paginated: PaginatedInvoices = {
      items: [],
      total: 0,
      page: 1,
      pageSize: 25,
    };
    vi.mocked(invoiceRepo.list).mockResolvedValue(paginated);
    const result = await listInvoices(owner, {});
    expect(result).toEqual(paginated);
    expect(invoiceRepo.list).toHaveBeenCalled();
  });
});

describe("getInvoice", () => {
  it("member non può leggere", async () => {
    await expect(getInvoice(member, "i1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("fattura inesistente → NotFoundError", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(null);
    await expect(getInvoice(owner, "i1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("owner ottiene la fattura con le righe", async () => {
    const invoice = {
      id: "i1",
      lines: [{ title: "Sviluppo", quantity: 1, unitPrice: 100 }],
    } as InvoiceWithLines;
    vi.mocked(invoiceRepo.findById).mockResolvedValue(invoice);
    const result = await getInvoice(owner, "i1");
    expect(result).toEqual(invoice);
    expect(invoiceRepo.findById).toHaveBeenCalledWith("i1");
  });
});

describe("fattura collegata a un progetto", () => {
  it("il progetto è verificato sul cliente, e se non torna nulla viene salvato", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    vi.mocked(assertProjectOfClient).mockRejectedValueOnce(new ValidationError("x"));
    await expect(
      createInvoice(owner, {
        clientId: "c1",
        projectId: "p1",
        lines: [{ title: "Sviluppo", quantity: 1, unitPrice: 100 }],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(assertProjectOfClient).toHaveBeenCalledWith("p1", "c1");
    expect(invoiceRepo.create).not.toHaveBeenCalled();
  });
});

describe("createInvoice: modalità di fatturazione", () => {
  const nuova = { clientId: "c1", lines: [{ title: "X", quantity: 1, unitPrice: 100 }] };

  it("professionista: contatore dell'emittente, ambito = emittente, lock condiviso sulla modalità", async () => {
    await createInvoice(owner, nuova);
    expect(settingsRepo.lockInvoicingMode).toHaveBeenCalledWith(expect.anything(), "share");
    expect(userRepo.reserveInvoiceSequence).toHaveBeenCalledWith("o1", new Date().getFullYear(), expect.anything());
    expect(invoiceRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ number: "MR-2025-001", numberingScope: "o1", issuedByUserId: "o1" }),
      "o1",
      expect.anything(),
    );
  });

  it("azienda: contatore dell'azienda, ambito `organization`, regime dell'azienda, responsabile = chi crea", async () => {
    vi.mocked(settingsRepo.lockInvoicingMode).mockResolvedValue("azienda");
    vi.mocked(settingsRepo.reserveInvoiceSequence).mockResolvedValue({ prefix: "AC", year: 2026, sequence: 7 });
    vi.mocked(settingsRepo.read).mockResolvedValue({ ...DEFAULT_SETTINGS, companyTaxRegime: "forfettario" } as never);
    await createInvoice(owner, nuova);
    expect(userRepo.reserveInvoiceSequence).not.toHaveBeenCalled();
    expect(invoiceRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        number: "AC-2026-007",
        numberingScope: "organization",
        issuerTaxRegime: "forfettario",
        taxRate: 0,
        issuedByUserId: "o1",
      }),
      "o1",
      expect.anything(),
    );
  });

  it("l'emittente deve essere un membro: altrimenti ValidationError e nessun numero riservato", async () => {
    vi.mocked(userRepo.findById).mockResolvedValue(null);
    await expect(createInvoice(owner, { ...nuova, issuedByUserId: "altrove" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(userRepo.reserveInvoiceSequence).not.toHaveBeenCalled();
  });
});

describe("fatture nate in un'altra modalità", () => {
  it("updateInvoice: il regime segue l'ambito della fattura, non la modalità di oggi", async () => {
    // Nata da un professionista forfettario; oggi l'azienda è ordinaria.
    vi.mocked(invoiceRepo.findById).mockResolvedValue(
      createInvoiceFixture({ issuedByUserId: "u9", numberingScope: "u9", issuerTaxRegime: "forfettario" }),
    );
    vi.mocked(userRepo.getProfile).mockResolvedValue({
      taxRegime: "forfettario",
      contributoPrevidenzialeRate: 0,
    } as never);
    await updateInvoice(owner, "i1", { clientId: "c1", lines: [{ title: "X", quantity: 1, unitPrice: 100 }] });
    expect(userRepo.getProfile).toHaveBeenCalledWith("u9", expect.anything());
    expect(invoiceRepo.replaceLinesAndUpdate).toHaveBeenCalledWith(
      "i1",
      expect.objectContaining({ issuerTaxRegime: "forfettario", taxRate: 0 }),
      "o1",
      undefined,
    );
  });

  it("duplicateInvoice tra ambiti diversi: la copia prende regime e contributo dell'emittente di oggi", async () => {
    vi.mocked(settingsRepo.lockInvoicingMode).mockResolvedValue("azienda");
    vi.mocked(settingsRepo.reserveInvoiceSequence).mockResolvedValue({ prefix: "AC", year: 2026, sequence: 1 });
    vi.mocked(settingsRepo.read).mockResolvedValue({ ...DEFAULT_SETTINGS, companyTaxRegime: "ordinario" } as never);
    vi.mocked(invoiceRepo.findById).mockResolvedValue(
      createInvoiceFixture({
        issuedByUserId: "u9",
        numberingScope: "u9",
        issuerTaxRegime: "forfettario",
        taxRate: 0,
        taxAmount: 0,
      }),
    );
    await duplicateInvoice(owner, "i1");
    expect(invoiceRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ numberingScope: "organization", issuerTaxRegime: "ordinario", taxRate: 22 }),
      "o1",
      expect.anything(),
    );
  });
});
