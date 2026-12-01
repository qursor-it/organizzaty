import { describe, it, expect, vi, beforeEach } from "vitest";
import { PersonalInvoiceStatus, Role } from "@/generated/prisma/client";
import {
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  PermissionDeniedError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./personal-finance.repository");
// createPersonalAccount riusa il repository del modulo money (stesso schema
// di CreateAccountInput): mockato qui, la sua logica ha già i suoi test.
vi.mock("@/modules/money/money.repository");
// I movimenti di incasso/storno passano da money.service.createAutoMovement:
// mockato per intero, la logica di persistMovement ha già i suoi test in
// money.test.ts — qui si verifica solo CON QUALI ARGOMENTI lo chiamiamo.
vi.mock("@/modules/money/money.service");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  recordAudit: vi.fn(),
  writeAuditLog: vi.fn(),
}));
vi.mock("@/modules/settings/settings.service", () => ({ getSettings: vi.fn() }));
// $transaction esegue subito il callback passando il mock stesso come tx.
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});

import * as repo from "./personal-finance.repository";
import { getSettings } from "@/modules/settings/settings.service";
import * as moneyRepo from "@/modules/money/money.repository";
import * as moneyService from "@/modules/money/money.service";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import {
  computeReversalPairs,
  ensurePersonalAccounts,
  createPersonalClient as createClientService,
  createPersonalInvoice,
  createPersonalTaxPayment as createTaxPaymentService,
  deletePersonalClient,
  deletePersonalInvoice,
  deletePersonalTaxPayment,
  getPersonalFinanceOverview,
  setPersonalInvoiceStatus,
  suggestNextNumber,
  updatePersonalAccounts,
  updatePersonalClient,
  updatePersonalInvoice,
  updatePersonalTaxRates,
} from "./personal-finance.service";
import {
  createPersonalClient,
  createPersonalInvoice as personalInvoice,
  createPersonalTaxPayment,
} from "@/tests/factories";

const me: AuthUser = { id: "u1", role: Role.member, isActive: true };
const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const noAccess: AuthUser = {
  id: "u2",
  role: Role.member,
  isActive: true,
  moduleAccess: { personal_finance: "none" },
};

function mockEmptyOverviewRepo() {
  vi.mocked(repo.getTaxRates).mockResolvedValue({
    personalTaxRate: null,
    companyTaxRate: null,
  });
  vi.mocked(repo.listInvoicesByIssueDate).mockResolvedValue([]);
  vi.mocked(repo.listInvoicesPaidBetween).mockResolvedValue([]);
  vi.mocked(repo.listTaxPaymentsBetween).mockResolvedValue([]);
  vi.mocked(repo.listCompanyPaymentsCollectedBetween).mockResolvedValue([]);
  vi.mocked(repo.listClients).mockResolvedValue([]);
  vi.mocked(repo.latestInvoiceNumber).mockResolvedValue(null);
  vi.mocked(repo.clientNamesByIds).mockResolvedValue(new Map());
  vi.mocked(repo.listPickableAccounts).mockResolvedValue([]);
  vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
    personalMainAccountId: null,
    personalTaxAccountId: null,
    companyMainAccountId: null,
    companyTaxAccountId: null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSettings).mockResolvedValue({ invoicingMode: "professionista" } as never);
});

describe("suggestNextNumber", () => {
  it("senza precedenti: 1/<anno>", () => {
    expect(suggestNextNumber(null, 2026)).toBe("1/2026");
  });

  it("incrementa l'ultimo gruppo di cifre preservando il padding", () => {
    expect(suggestNextNumber("003/2026", 2026)).toBe("004/2026");
  });

  it("incrementa anche formati prefissati", () => {
    expect(suggestNextNumber("FT-12", 2026)).toBe("FT-13");
  });

  it("numero senza cifre: riparte da 1/<anno>", () => {
    expect(suggestNextNumber("bozza", 2026)).toBe("1/2026");
  });

  it("cifre in mezzo: incrementa l'ULTIMO gruppo", () => {
    expect(suggestNextNumber("2026-07", 2026)).toBe("2026-08");
  });
});

describe("getPersonalFinanceOverview", () => {
  it("finestra dell'anno fiscale in ora di Roma (CET)", async () => {
    mockEmptyOverviewRepo();
    const res = await getPersonalFinanceOverview(me, { year: "2026" });
    expect(res.year).toBe(2026);
    expect(repo.listInvoicesByIssueDate).toHaveBeenCalledWith(
      "u1",
      new Date("2025-12-31T23:00:00.000Z"),
      new Date("2026-12-31T23:00:00.000Z"),
    );
  });

  it("anno invalido: usa l'anno corrente", async () => {
    mockEmptyOverviewRepo();
    const res = await getPersonalFinanceOverview(me, { year: "abc" });
    expect(res.year).toBe(new Date().getFullYear());
  });

  it("stats: personali + quota aziendale con le due percentuali", async () => {
    mockEmptyOverviewRepo();
    vi.mocked(repo.getTaxRates).mockResolvedValue({
      personalTaxRate: 30,
      companyTaxRate: 20,
    });
    vi.mocked(repo.listInvoicesByIssueDate).mockResolvedValue([
      personalInvoice({ amount: 1000 }),
      personalInvoice({ amount: 500, status: PersonalInvoiceStatus.cancelled }),
    ]);
    vi.mocked(repo.listInvoicesPaidBetween).mockResolvedValue([
      personalInvoice({
        amount: 1000,
        status: PersonalInvoiceStatus.paid,
        paidAt: new Date("2026-03-10T00:00:00.000Z"),
      }),
    ]);
    vi.mocked(repo.listCompanyPaymentsCollectedBetween).mockResolvedValue([
      {
        paymentId: "cp1",
        paymentDate: new Date("2026-04-05T00:00:00.000Z"),
        amount: 2000,
        invoiceNumber: "MR-2026-001",
        clientName: "Acme",
        issuedByName: "Un altro utente",
      },
    ]);
    vi.mocked(repo.listTaxPaymentsBetween).mockResolvedValue([
      createPersonalTaxPayment({ amount: 200 }),
    ]);

    const res = await getPersonalFinanceOverview(me, { year: "2026" });
    // Fatturato: solo le 1000 personali (cancelled esclusa) — l'aziendale
    // incassato non è più "emesso" in questa vista.
    expect(res.stats.invoiced).toBe(1000);
    expect(res.stats.collectedPersonal).toBe(1000);
    expect(res.stats.collectedCompany).toBe(2000);
    expect(res.stats.collected).toBe(3000);
    // Accantonamento: 1000×30% + 2000×20% = 700.
    expect(res.stats.taxAccrued).toBe(700);
    expect(res.stats.taxPaid).toBe(200);
    expect(res.stats.taxDue).toBe(500);
    expect(res.stats.net).toBe(2300);
    // Serie mensile per mese Rome: marzo personale, aprile aziendale.
    expect(res.monthly[2]).toEqual({ month: 2, personal: 1000, company: 0 });
    expect(res.monthly[3]).toEqual({ month: 3, personal: 0, company: 2000 });
  });

  it("fatture aziendali incassate: passa lo slot companyMainAccountId alla query dei pagamenti", async () => {
    mockEmptyOverviewRepo();
    vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
      personalMainAccountId: null,
      personalTaxAccountId: null,
      companyMainAccountId: "acc-company",
      companyTaxAccountId: null,
    });

    await getPersonalFinanceOverview(me, { year: "2026" });

    expect(repo.listCompanyPaymentsCollectedBetween).toHaveBeenCalledWith(
      "acc-company",
      expect.any(Date),
      expect.any(Date),
    );
  });

  it("accantonamento personale: percentuale di OGNI fattura (fallback sull'aliquota generale se null), non un'unica aliquota sul totale", async () => {
    mockEmptyOverviewRepo();
    vi.mocked(repo.getTaxRates).mockResolvedValue({ personalTaxRate: 30, companyTaxRate: null });
    vi.mocked(repo.listInvoicesPaidBetween).mockResolvedValue([
      personalInvoice({
        amount: 1000,
        taxPercent: 10,
        status: PersonalInvoiceStatus.paid,
        paidAt: new Date("2026-03-10T00:00:00.000Z"),
      }),
      personalInvoice({
        amount: 1000,
        taxPercent: null,
        status: PersonalInvoiceStatus.paid,
        paidAt: new Date("2026-04-10T00:00:00.000Z"),
      }),
    ]);
    const res = await getPersonalFinanceOverview(me, { year: "2026" });
    // 1000×10% (percentuale propria) + 1000×30% (taxPercent null → fallback sull'aliquota generale).
    expect(res.stats.taxAccrued).toBe(400);
  });

  it("senza percentuali impostate l'accantonamento è 0", async () => {
    mockEmptyOverviewRepo();
    vi.mocked(repo.listInvoicesPaidBetween).mockResolvedValue([
      personalInvoice({
        amount: 800,
        status: PersonalInvoiceStatus.paid,
        paidAt: new Date("2026-05-01T00:00:00.000Z"),
      }),
    ]);
    const res = await getPersonalFinanceOverview(me, { year: "2026" });
    expect(res.stats.taxAccrued).toBe(0);
    expect(res.stats.net).toBe(800);
  });

  it("arricchisce le fatture col nome del cliente personale e deriva il numero suggerito dall'ultimo usato", async () => {
    mockEmptyOverviewRepo();
    vi.mocked(repo.listInvoicesByIssueDate).mockResolvedValue([
      personalInvoice({ personalClientId: "pc1" }),
    ]);
    vi.mocked(repo.clientNamesByIds).mockResolvedValue(new Map([["pc1", "Mario"]]));
    vi.mocked(repo.latestInvoiceNumber).mockResolvedValue("007/2026");

    const res = await getPersonalFinanceOverview(me, { year: "2026" });

    expect(res.invoices[0].clientName).toBe("Mario");
    expect(res.suggestedNumber).toBe("008/2026");
  });

  it("l'owner interroga comunque SOLO i propri dati (actor.id)", async () => {
    mockEmptyOverviewRepo();
    await getPersonalFinanceOverview(owner, {});
    expect(repo.listInvoicesByIssueDate).toHaveBeenCalledWith(
      "o1",
      expect.any(Date),
      expect.any(Date),
    );
    expect(repo.listClients).toHaveBeenCalledWith("o1");
  });
});

describe("getPersonalFinanceOverview: incassi aziendali", () => {
  const incasso = {
    paymentId: "p1",
    paymentDate: new Date("2026-03-10"),
    amount: 500,
    invoiceNumber: "FT-2026-001",
    clientName: "Acme",
    issuedByName: "Mario",
  };

  it("modalità professionista: gli incassi del conto aziendale entrano nei numeri della persona", async () => {
    mockEmptyOverviewRepo();
    vi.mocked(getSettings).mockResolvedValue({ invoicingMode: "professionista" } as never);
    vi.mocked(repo.listCompanyPaymentsCollectedBetween).mockResolvedValue([incasso]);
    const o = await getPersonalFinanceOverview(me, {});
    expect(o.companyIncomeEnabled).toBe(true);
    expect(o.stats.collectedCompany).toBe(500);
    expect(o.companyPayments).toHaveLength(1);
  });

  it("modalità azienda: gli incassi dell'azienda non sono della persona, e non si interroga nemmeno il repository", async () => {
    mockEmptyOverviewRepo();
    vi.mocked(getSettings).mockResolvedValue({ invoicingMode: "azienda" } as never);
    vi.mocked(repo.listCompanyPaymentsCollectedBetween).mockResolvedValue([incasso]);
    const o = await getPersonalFinanceOverview(me, {});
    expect(o.companyIncomeEnabled).toBe(false);
    expect(o.stats.collectedCompany).toBe(0);
    expect(o.companyPayments).toEqual([]);
    expect(repo.listCompanyPaymentsCollectedBetween).not.toHaveBeenCalled();
  });
});

describe("permessi modulo personal_finance", () => {
  it("senza accesso al modulo: negato sia in lettura (overview) che in scrittura (creazione fattura)", async () => {
    await expect(
      getPersonalFinanceOverview(noAccess, {}),
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    await expect(
      createPersonalInvoice(noAccess, {
        personalClientId: "pc1",
        number: "1/2026",
        issueDate: "2026-07-01",
        description: "X",
        amount: 10,
        currency: "EUR",
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("clienti personali", () => {
  it("crea con audit SENZA payload", async () => {
    vi.mocked(repo.createClient).mockResolvedValue(createPersonalClient({ id: "pc1" }));
    await createClientService(me, { name: "Mario" });
    expect(repo.createClient).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ name: "Mario" }),
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      {
        userId: "u1",
        action: "personal_client.created",
        entityType: "PersonalClient",
        entityId: "pc1",
      },
      expect.anything(),
    );
    const auditInput = vi.mocked(recordAudit).mock.calls[0][0];
    expect(auditInput).not.toHaveProperty("after");
    expect(auditInput).not.toHaveProperty("before");
  });

  it("nome vuoto rifiutato", async () => {
    await expect(createClientService(me, { name: "  " })).rejects.toThrow();
    expect(repo.createClient).not.toHaveBeenCalled();
  });

  it("update di un cliente altrui/inesistente: NotFound", async () => {
    vi.mocked(repo.findClientById).mockResolvedValue(null);
    await expect(
      updatePersonalClient(me, "pc-altrui", { name: "X" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(repo.updateClient).not.toHaveBeenCalled();
  });

  it("delete soft con audit", async () => {
    vi.mocked(repo.findClientById).mockResolvedValue(createPersonalClient({ id: "pc1" }));
    await deletePersonalClient(me, "pc1");
    expect(repo.softDeleteClient).toHaveBeenCalledWith("u1", "pc1", expect.anything());
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "personal_client.deleted" }),
      expect.anything(),
    );
  });
});

describe("fatture personali", () => {
  beforeEach(() => {
    vi.mocked(repo.findClientById).mockResolvedValue(createPersonalClient({ id: "pc1" }));
    vi.mocked(repo.invoiceNumberExists).mockResolvedValue(false);
    // Conto di accredito: di default un proprio conto valido ("acc-1").
    vi.mocked(repo.findAccountById).mockResolvedValue({
      id: "acc-1",
      name: "Wallet",
      ownerUserId: "u1",
      isActive: true,
    });
    vi.mocked(repo.getTaxRates).mockResolvedValue({
      personalTaxRate: null,
      companyTaxRate: null,
    });
    vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
      personalMainAccountId: null,
      personalTaxAccountId: null,
      companyMainAccountId: null,
      companyTaxAccountId: null,
    });
    // Nessun movimento storico collegato, salvo quando un test lo imposta.
    vi.mocked(moneyRepo.listMovementsByPersonalInvoiceId).mockResolvedValue([]);
  });

  it("crea con audit senza payload (amount stringa dal form → coerce)", async () => {
    vi.mocked(repo.createInvoice).mockResolvedValue(personalInvoice({ id: "pi1" }));
    await createPersonalInvoice(me, {
      personalClientId: "pc1",
      number: "1/2026",
      issueDate: "2026-07-01",
      description: "Consulenza",
      amount: "1000",
      currency: "EUR",
      toAccountId: "acc-1",
    });
    expect(repo.createInvoice).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ number: "1/2026", amount: 1000, toAccountId: "acc-1" }),
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "personal_invoice.created", entityId: "pi1" }),
      expect.anything(),
    );
  });

  it("taxPercent non specificato: usa personalTaxRate dell'utente, o 0 se non impostato", async () => {
    vi.mocked(repo.createInvoice).mockResolvedValue(personalInvoice({ id: "pi1" }));
    vi.mocked(repo.getTaxRates).mockResolvedValue({ personalTaxRate: 25, companyTaxRate: null });
    await createPersonalInvoice(me, {
      personalClientId: "pc1",
      number: "1/2026",
      issueDate: "2026-07-01",
      description: "X",
      amount: 1000,
      currency: "EUR",
      toAccountId: "acc-1",
    });
    expect(repo.createInvoice).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ taxPercent: 25 }),
      expect.anything(),
    );
  });

  it("cliente inesistente/altrui: NotFound", async () => {
    vi.mocked(repo.findClientById).mockResolvedValue(null);
    await expect(
      createPersonalInvoice(me, {
        personalClientId: "pc-x",
        number: "1/2026",
        issueDate: "2026-07-01",
        description: "X",
        amount: 10,
        currency: "EUR",
        toAccountId: "acc-1",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("numero già usato: Conflict", async () => {
    vi.mocked(repo.invoiceNumberExists).mockResolvedValue(true);
    await expect(
      createPersonalInvoice(me, {
        personalClientId: "pc1",
        number: "1/2026",
        issueDate: "2026-07-01",
        description: "X",
        amount: 10,
        currency: "EUR",
        toAccountId: "acc-1",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(repo.createInvoice).not.toHaveBeenCalled();
  });

  it("importo zero o negativo rifiutato", async () => {
    await expect(
      createPersonalInvoice(me, {
        personalClientId: "pc1",
        number: "1/2026",
        issueDate: "2026-07-01",
        description: "X",
        amount: 0,
        currency: "EUR",
        toAccountId: "acc-1",
      }),
    ).rejects.toThrow();
  });

  it.each([
    ["di un collega", "u2"],
    ["aziendale (nessun owner)", null],
  ] as const)("toAccountId %s: rifiutato (NotFound)", async (_label, ownerUserId) => {
    vi.mocked(repo.findAccountById).mockResolvedValue({
      id: "acc-altrui",
      name: "Conto",
      ownerUserId,
      isActive: true,
    });
    await expect(
      createPersonalInvoice(me, {
        personalClientId: "pc1",
        number: "1/2026",
        issueDate: "2026-07-01",
        description: "X",
        amount: 10,
        currency: "EUR",
        toAccountId: "acc-altrui",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(repo.createInvoice).not.toHaveBeenCalled();
  });

  it("update con cambio numero in conflitto: Conflict", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(personalInvoice({ id: "pi1" }));
    vi.mocked(repo.invoiceNumberExists).mockResolvedValue(true);
    await expect(
      updatePersonalInvoice(me, "pi1", { number: "2/2026" }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("update di fattura altrui/inesistente: NotFound", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(null);
    await expect(
      updatePersonalInvoice(me, "pi-x", { description: "X" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each(["toAccountId", "taxPercent"] as const)(
    "update di %s su una fattura incassata: rifiutato (Conflict)",
    async (field) => {
      vi.mocked(repo.findInvoiceById).mockResolvedValue(
        personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.paid }),
      );
      await expect(
        updatePersonalInvoice(me, "pi1", {
          [field]: field === "toAccountId" ? "acc-1" : 10,
        }),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(repo.updateInvoice).not.toHaveBeenCalled();
    },
  );

  it("update di toAccountId con un conto non proprio: NotFound", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(
      personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.issued }),
    );
    vi.mocked(repo.findAccountById).mockResolvedValue({
      id: "acc-az",
      name: "Conto aziendale",
      ownerUserId: null,
      isActive: true,
    });
    await expect(
      updatePersonalInvoice(me, "pi1", { toAccountId: "acc-az" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("issued → paid imposta paidAt (fornita o adesso)", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(
      personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.issued }),
    );
    await setPersonalInvoiceStatus(me, "pi1", {
      status: "paid",
      paidAt: "2026-07-15",
    });
    expect(repo.updateInvoice).toHaveBeenCalledWith(
      "u1",
      "pi1",
      { status: PersonalInvoiceStatus.paid, paidAt: new Date("2026-07-15T00:00:00.000Z") },
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "personal_invoice.status_changed" }),
      expect.anything(),
    );
  });

  it("paid → issued azzera paidAt", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(
      personalInvoice({
        id: "pi1",
        status: PersonalInvoiceStatus.paid,
        paidAt: new Date(),
      }),
    );
    await setPersonalInvoiceStatus(me, "pi1", { status: "issued" });
    expect(repo.updateInvoice).toHaveBeenCalledWith(
      "u1",
      "pi1",
      { status: PersonalInvoiceStatus.issued, paidAt: null },
      expect.anything(),
    );
  });

  it("cancelled → paid non è consentita", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(
      personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.cancelled }),
    );
    await expect(
      setPersonalInvoiceStatus(me, "pi1", { status: "paid" }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    expect(repo.updateInvoice).not.toHaveBeenCalled();
  });

  it("stesso stato: no-op senza scritture", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(
      personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.issued }),
    );
    await setPersonalInvoiceStatus(me, "pi1", { status: "issued" });
    expect(repo.updateInvoice).not.toHaveBeenCalled();
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it("paid con paidAt di un altro giorno: storna e ricrea i movimenti con la nuova data", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(
      personalInvoice({
        id: "pi1",
        status: PersonalInvoiceStatus.paid,
        paidAt: new Date("2026-07-15T00:00:00.000Z"),
        toAccountId: "acc-main",
        taxPercent: 0,
      }),
    );
    vi.mocked(moneyRepo.listMovementsByPersonalInvoiceId).mockResolvedValue([
      {
        fromAccountId: null,
        toAccountId: "acc-main",
        amount: 1000,
        reason: "Incasso fattura personale",
        createdAt: new Date("2026-07-15T10:00:00Z"),
      },
    ]);
    await setPersonalInvoiceStatus(me, "pi1", { status: "paid", paidAt: "2026-07-20" });
    expect(repo.updateInvoice).toHaveBeenCalledWith(
      "u1",
      "pi1",
      { paidAt: new Date("2026-07-20T00:00:00.000Z") },
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "personal_invoice.paid_at_changed" }),
      expect.anything(),
    );
    expect(moneyService.createAutoMovement).toHaveBeenCalledTimes(2);
    expect(moneyService.createAutoMovement).toHaveBeenNthCalledWith(
      1,
      me,
      expect.objectContaining({ fromAccountId: "acc-main", amount: 1000 }),
      expect.anything(),
    );
    expect(moneyService.createAutoMovement).toHaveBeenNthCalledWith(
      2,
      me,
      expect.objectContaining({
        toAccountId: "acc-main",
        movementDate: new Date("2026-07-20T00:00:00.000Z"),
      }),
      expect.anything(),
    );
  });

  it("paid con paidAt dello stesso giorno: no-op", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(
      personalInvoice({
        id: "pi1",
        status: PersonalInvoiceStatus.paid,
        paidAt: new Date("2026-07-15T08:30:00.000Z"),
      }),
    );
    await setPersonalInvoiceStatus(me, "pi1", { status: "paid", paidAt: "2026-07-15" });
    expect(repo.updateInvoice).not.toHaveBeenCalled();
    expect(moneyService.createAutoMovement).not.toHaveBeenCalled();
  });

  it("delete di fattura altrui/inesistente: NotFound", async () => {
    vi.mocked(repo.findInvoiceById).mockResolvedValue(null);
    await expect(deletePersonalInvoice(me, "pi-x")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  describe("movimenti dell'incasso", () => {
    it("paid crea il movimento di incasso e, con percentuale > 0, anche l'accantonamento", async () => {
      vi.mocked(repo.findInvoiceById).mockResolvedValue(
        personalInvoice({
          id: "pi1",
          status: PersonalInvoiceStatus.issued,
          number: "3/2026",
          amount: 1000,
          toAccountId: "acc-main",
          taxPercent: 20,
        }),
      );
      vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
        personalMainAccountId: "acc-main",
        personalTaxAccountId: "acc-tax",
        companyMainAccountId: null,
        companyTaxAccountId: null,
      });

      await setPersonalInvoiceStatus(me, "pi1", { status: "paid", paidAt: "2026-07-15" });

      expect(moneyService.createAutoMovement).toHaveBeenCalledTimes(2);
      expect(moneyService.createAutoMovement).toHaveBeenNthCalledWith(
        1,
        me,
        expect.objectContaining({
          toAccountId: "acc-main",
          amount: 1000,
          reason: "Incasso fattura personale 3/2026",
          personalInvoiceId: "pi1",
        }),
        expect.anything(),
      );
      expect(moneyService.createAutoMovement).toHaveBeenNthCalledWith(
        2,
        me,
        expect.objectContaining({
          fromAccountId: "acc-main",
          toAccountId: "acc-tax",
          amount: 200,
          reason: "Accantonamento tasse 20% – 3/2026",
          personalInvoiceId: "pi1",
        }),
        expect.anything(),
      );
    });

    it("taxPercent 0: crea solo il movimento di incasso", async () => {
      vi.mocked(repo.findInvoiceById).mockResolvedValue(
        personalInvoice({
          id: "pi1",
          status: PersonalInvoiceStatus.issued,
          toAccountId: "acc-main",
          taxPercent: 0,
        }),
      );
      await setPersonalInvoiceStatus(me, "pi1", { status: "paid" });
      expect(moneyService.createAutoMovement).toHaveBeenCalledTimes(1);
    });

    it("fattura legacy senza toAccountId: incassa sul conto principale personale", async () => {
      vi.mocked(repo.findInvoiceById).mockResolvedValue(
        personalInvoice({
          id: "pi1",
          status: PersonalInvoiceStatus.issued,
          toAccountId: null,
          taxPercent: 0,
        }),
      );
      vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
        personalMainAccountId: "acc-main",
        personalTaxAccountId: null,
        companyMainAccountId: null,
        companyTaxAccountId: null,
      });
      await setPersonalInvoiceStatus(me, "pi1", { status: "paid" });
      expect(moneyService.createAutoMovement).toHaveBeenCalledWith(
        me,
        expect.objectContaining({ toAccountId: "acc-main" }),
        expect.anything(),
      );
    });

    it("fattura legacy senza toAccountId e senza conto principale: nessun movimento", async () => {
      vi.mocked(repo.findInvoiceById).mockResolvedValue(
        personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.issued, toAccountId: null }),
      );
      await setPersonalInvoiceStatus(me, "pi1", { status: "paid" });
      expect(moneyService.createAutoMovement).not.toHaveBeenCalled();
    });

    it("paid → issued storna i movimenti netti dell'incasso (from/to scambiati)", async () => {
      vi.mocked(repo.findInvoiceById).mockResolvedValue(
        personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.paid, number: "3/2026" }),
      );
      vi.mocked(moneyRepo.listMovementsByPersonalInvoiceId).mockResolvedValue([
        {
          fromAccountId: null,
          toAccountId: "acc-main",
          amount: 1000,
          reason: "Incasso fattura personale 3/2026",
          createdAt: new Date("2026-07-15T10:00:00Z"),
        },
        {
          fromAccountId: "acc-main",
          toAccountId: "acc-tax",
          amount: 200,
          reason: "Accantonamento tasse 20% – 3/2026",
          createdAt: new Date("2026-07-15T10:00:01Z"),
        },
      ]);

      await setPersonalInvoiceStatus(me, "pi1", { status: "issued" });

      expect(moneyService.createAutoMovement).toHaveBeenCalledTimes(2);
      expect(moneyService.createAutoMovement).toHaveBeenCalledWith(
        me,
        expect.objectContaining({
          fromAccountId: "acc-main",
          toAccountId: null,
          amount: 1000,
          reason: "Storno: Incasso fattura personale 3/2026",
          personalInvoiceId: "pi1",
        }),
        expect.anything(),
      );
      expect(moneyService.createAutoMovement).toHaveBeenCalledWith(
        me,
        expect.objectContaining({
          fromAccountId: "acc-tax",
          toAccountId: "acc-main",
          amount: 200,
          reason: "Storno: Accantonamento tasse 20% – 3/2026",
          personalInvoiceId: "pi1",
        }),
        expect.anything(),
      );
    });

    it("delete di una fattura incassata storna anch'esso i movimenti netti", async () => {
      vi.mocked(repo.findInvoiceById).mockResolvedValue(
        personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.paid }),
      );
      vi.mocked(moneyRepo.listMovementsByPersonalInvoiceId).mockResolvedValue([
        {
          fromAccountId: null,
          toAccountId: "acc-main",
          amount: 1000,
          reason: "Incasso",
          createdAt: new Date(),
        },
      ]);
      await deletePersonalInvoice(me, "pi1");
      expect(repo.softDeleteInvoice).toHaveBeenCalledWith("u1", "pi1", expect.anything());
      expect(moneyService.createAutoMovement).toHaveBeenCalledWith(
        me,
        expect.objectContaining({ fromAccountId: "acc-main", toAccountId: null, amount: 1000 }),
        expect.anything(),
      );
    });

    it("delete di una fattura non incassata: nessuno storno", async () => {
      vi.mocked(repo.findInvoiceById).mockResolvedValue(
        personalInvoice({ id: "pi1", status: PersonalInvoiceStatus.issued }),
      );
      await deletePersonalInvoice(me, "pi1");
      expect(moneyService.createAutoMovement).not.toHaveBeenCalled();
    });
  });
});

describe("computeReversalPairs", () => {
  function mv(over: Partial<Parameters<typeof computeReversalPairs>[0][number]> = {}) {
    return {
      fromAccountId: null,
      toAccountId: "a",
      amount: 100,
      reason: "r",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      ...over,
    };
  }

  it("un solo movimento: storno esatto, from/to scambiati", () => {
    expect(
      computeReversalPairs([mv({ toAccountId: "a", amount: 1000, reason: "Incasso" })]),
    ).toEqual([{ reverseFrom: "a", reverseTo: null, amount: 1000, reason: "Incasso" }]);
  });

  it("movimento già stornato in precedenza: netto zero, nessun nuovo storno", () => {
    const pairs = computeReversalPairs([
      mv({ toAccountId: "a", amount: 1000, reason: "Incasso", createdAt: new Date("2026-01-01") }),
      mv({
        fromAccountId: "a",
        toAccountId: null,
        amount: 1000,
        reason: "Storno: Incasso",
        createdAt: new Date("2026-01-02"),
      }),
    ]);
    expect(pairs).toEqual([]);
  });

  it("due coppie di conti indipendenti: uno storno per ciascuna", () => {
    const pairs = computeReversalPairs([
      mv({ toAccountId: "a", amount: 1000, reason: "Incasso" }),
      mv({ fromAccountId: "a", toAccountId: "b", amount: 200, reason: "Accantonamento" }),
    ]);
    expect(pairs).toHaveLength(2);
    expect(pairs).toEqual(
      expect.arrayContaining([
        { reverseFrom: "a", reverseTo: null, amount: 1000, reason: "Incasso" },
        { reverseFrom: "b", reverseTo: "a", amount: 200, reason: "Accantonamento" },
      ]),
    );
  });
});

describe("versamenti tasse", () => {
  it("crea con audit senza payload", async () => {
    vi.mocked(repo.createTaxPayment).mockResolvedValue(
      createPersonalTaxPayment({ id: "tp1" }),
    );
    await createTaxPaymentService(me, {
      amount: 500,
      currency: "EUR",
      paidAt: "2026-06-30",
    });
    expect(repo.createTaxPayment).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ amount: 500 }),
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "personal_tax_payment.created",
        entityId: "tp1",
      }),
      expect.anything(),
    );
  });

  it("delete di versamento altrui/inesistente: NotFound", async () => {
    vi.mocked(repo.findTaxPaymentById).mockResolvedValue(null);
    await expect(deletePersonalTaxPayment(me, "tp-x")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("percentuali di accantonamento", () => {
  it("aggiorna le percentuali (anche una sola) con audit", async () => {
    await updatePersonalTaxRates(me, { personalTaxRate: "30" });
    expect(repo.setTaxRates).toHaveBeenCalledWith(
      "u1",
      { personalTaxRate: 30 },
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "personal_finance.rates_updated" }),
      expect.anything(),
    );
  });

  it("oltre 100 rifiutata", async () => {
    await expect(
      updatePersonalTaxRates(me, { companyTaxRate: 101 }),
    ).rejects.toThrow();
    expect(repo.setTaxRates).not.toHaveBeenCalled();
  });

  it("input vuoto: nessuna scrittura", async () => {
    await updatePersonalTaxRates(me, {});
    expect(repo.setTaxRates).not.toHaveBeenCalled();
    expect(recordAudit).not.toHaveBeenCalled();
  });
});

describe("conti personali", () => {
  beforeEach(() => {
    mockEmptyOverviewRepo();
  });

  it("selezionabilità in base all'accesso money: member solo i conti propri, owner tutti quelli attivi", async () => {
    await getPersonalFinanceOverview(me, {});
    expect(repo.listPickableAccounts).toHaveBeenCalledWith("u1", false);

    await getPersonalFinanceOverview(owner, {});
    expect(repo.listPickableAccounts).toHaveBeenCalledWith("o1", true);
  });

  it("i conti scelti arrivano col saldo derivato (i 4 slot)", async () => {
    vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
      personalMainAccountId: "acc-main",
      personalTaxAccountId: "acc-tax",
      companyMainAccountId: "acc-cmain",
      companyTaxAccountId: "acc-ctax",
    });
    vi.mocked(repo.accountWithBalance).mockImplementation(async (id) => ({
      id,
      name: `Conto ${id}`,
      ownerUserId: "u1",
      balance: id === "acc-main" ? 4200 : id === "acc-tax" ? 650 : 100,
    }));
    const res = await getPersonalFinanceOverview(me, {});
    expect(res.accounts.personalMain).toEqual({
      id: "acc-main",
      name: "Conto acc-main",
      ownerUserId: "u1",
      balance: 4200,
    });
    expect(res.accounts.personalTax?.balance).toBe(650);
    expect(res.accounts.companyMain?.id).toBe("acc-cmain");
    expect(res.accounts.companyTax?.id).toBe("acc-ctax");
  });

  it("conto scelto ma non più selezionabile (riassegnato): saldo oscurato", async () => {
    vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
      personalMainAccountId: "acc-altrui",
      personalTaxAccountId: null,
      companyMainAccountId: null,
      companyTaxAccountId: null,
    });
    vi.mocked(repo.accountWithBalance).mockResolvedValue({
      id: "acc-altrui",
      name: "Wallet di un altro",
      ownerUserId: "a1",
      balance: 9999,
    });
    const res = await getPersonalFinanceOverview(me, {});
    expect(res.accounts.personalMain?.balance).toBeNull();
    expect(res.accounts.personalMain?.name).toBe("Wallet di un altro");
  });

  it("updatePersonalAccounts: conto aziendale ok, con audit senza payload", async () => {
    vi.mocked(repo.findAccountById).mockResolvedValue({
      id: "acc-az",
      name: "Conto aziendale",
      ownerUserId: null,
      isActive: true,
    });
    await updatePersonalAccounts(owner, { companyMainAccountId: "acc-az" });
    expect(repo.setPersonalAccounts).toHaveBeenCalledWith(
      "o1",
      { companyMainAccountId: "acc-az" },
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "personal_finance.accounts_updated" }),
      expect.anything(),
    );
  });

  it.each(["companyMainAccountId", "companyTaxAccountId"] as const)(
    "%s: rifiuta un conto personale (anche proprio)",
    async (field) => {
      vi.mocked(repo.findAccountById).mockResolvedValue({
        id: "acc-1",
        name: "Wallet",
        ownerUserId: "u1",
        isActive: true,
      });
      await expect(
        updatePersonalAccounts(owner, { [field]: "acc-1" }),
      ).rejects.toBeInstanceOf(NotFoundError);
    },
  );

  it.each(["companyMainAccountId", "companyTaxAccountId"] as const)(
    "%s: un conto aziendale è negato al member senza money (NotFound) ma permesso all'owner",
    async (field) => {
      vi.mocked(repo.findAccountById).mockResolvedValue({
        id: "acc-az",
        name: "Conto aziendale",
        ownerUserId: null,
        isActive: true,
      });

      await expect(
        updatePersonalAccounts(me, { [field]: "acc-az" }),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(repo.setPersonalAccounts).not.toHaveBeenCalled();

      await updatePersonalAccounts(owner, { [field]: "acc-az" });
      expect(repo.setPersonalAccounts).toHaveBeenCalled();
    },
  );

  it("conto inattivo o inesistente: NotFound", async () => {
    vi.mocked(repo.findAccountById).mockResolvedValue({
      id: "acc-x",
      name: "Vecchio",
      ownerUserId: null,
      isActive: false,
    });
    await expect(
      updatePersonalAccounts(owner, { companyMainAccountId: "acc-x" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("azzera un conto con stringa vuota, senza validarlo", async () => {
    await updatePersonalAccounts(me, { companyMainAccountId: "" });
    expect(repo.findAccountById).not.toHaveBeenCalled();
    expect(repo.setPersonalAccounts).toHaveBeenCalledWith(
      "u1",
      { companyMainAccountId: null },
      expect.anything(),
    );
  });

  it("ensurePersonalAccounts: crea solo i conti personali mancanti e li assegna, con audit", async () => {
    vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
      personalMainAccountId: "acc-esistente",
      personalTaxAccountId: null,
      companyMainAccountId: "acc-az",
      companyTaxAccountId: null,
    });
    vi.mocked(repo.findAccountById).mockResolvedValue({
      id: "acc-esistente",
      name: "Conto personale",
      ownerUserId: "u1",
      isActive: true,
    });
    vi.mocked(moneyRepo.createAccount).mockResolvedValue({
      id: "acc-tasse",
      ownerUserId: "u1",
    } as never);

    await ensurePersonalAccounts(me);

    expect(moneyRepo.createAccount).toHaveBeenCalledTimes(1);
    expect(moneyRepo.createAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Conto tasse personale",
        initialBalance: 0,
        ownerUserId: "u1",
      }),
    );
    expect(repo.setPersonalAccounts).toHaveBeenCalledWith(
      "u1",
      { personalTaxAccountId: "acc-tasse" },
      expect.anything(),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "personal_account.created", entityId: "acc-tasse" }),
    );
  });

  it("ensurePersonalAccounts: slot già pieni → non fa nulla", async () => {
    vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
      personalMainAccountId: "a",
      personalTaxAccountId: "b",
      companyMainAccountId: null,
      companyTaxAccountId: null,
    });
    vi.mocked(repo.findAccountById).mockImplementation(async (id) => ({
      id,
      name: id,
      ownerUserId: "u1",
      isActive: true,
    }));
    await ensurePersonalAccounts(me);
    expect(moneyRepo.createAccount).not.toHaveBeenCalled();
    expect(repo.setPersonalAccounts).not.toHaveBeenCalled();
  });

  it.each([
    ["eliminato", null],
    ["disattivato", { id: "old", name: "x", ownerUserId: "u1", isActive: false }],
    ["aziendale", { id: "old", name: "x", ownerUserId: null, isActive: true }],
    ["di un altro utente", { id: "old", name: "x", ownerUserId: "u2", isActive: true }],
  ])("ensurePersonalAccounts: slot su conto %s → lo ricrea e riassegna", async (_, account) => {
    vi.mocked(repo.getPersonalAccounts).mockResolvedValue({
      personalMainAccountId: "old",
      personalTaxAccountId: "tax",
      companyMainAccountId: null,
      companyTaxAccountId: null,
    });
    vi.mocked(repo.findAccountById).mockImplementation(async (id) =>
      id === "tax" ? { id, name: "t", ownerUserId: "u1", isActive: true } : account,
    );
    vi.mocked(moneyRepo.createAccount).mockResolvedValue({ id: "new", ownerUserId: "u1" } as never);

    await ensurePersonalAccounts(me);

    expect(moneyRepo.createAccount).toHaveBeenCalledTimes(1);
    expect(moneyRepo.createAccount).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Conto personale", ownerUserId: "u1" }),
    );
    expect(repo.setPersonalAccounts).toHaveBeenCalledWith(
      "u1",
      { personalMainAccountId: "new" },
      expect.anything(),
    );
  });

  it("ensurePersonalAccounts: feature disattivata → PermissionDenied", async () => {
    await expect(ensurePersonalAccounts(noAccess)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(moneyRepo.createAccount).not.toHaveBeenCalled();
  });
});
