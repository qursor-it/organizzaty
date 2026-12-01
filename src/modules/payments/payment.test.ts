import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  PaymentMethod,
  PaymentStatus,
  Role,
} from "@/generated/prisma/client";
import {
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./payment.repository");
vi.mock("@/modules/clients/client.repository");
vi.mock("@/modules/invoices/invoice.repository");
vi.mock("@/modules/users/user.repository");
vi.mock("@/modules/settings/settings.repository");
vi.mock("@/modules/money/money.service", () => ({
  createAutoMovement: vi.fn(() => Promise.resolve({ id: "mv2" })),
  removeMovement: vi.fn(() => Promise.resolve({})),
  deleteLinkedMovements: vi.fn(() => Promise.resolve(["mv1"])),
  listLinkedMovements: vi.fn(() => Promise.resolve([])),
  readMovement: vi.fn(() => Promise.resolve({ id: "mvOld", toAccountId: "acc1", reason: "Pagamento ricevuto" })),
  // Default: ogni id è un conto aziendale valido — i test della guardia
  // sovrascrivono questi due mock per simulare un conto personale.
  assertCompanyAccount: vi.fn(() => Promise.resolve()),
  isCompanyAccount: vi.fn(() => Promise.resolve(true)),
}));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
vi.mock("@/modules/invoices/invoice.service", () => ({ changeInvoiceStatus: vi.fn() }));
// $transaction esegue subito il callback passando il mock stesso come tx.
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});

import * as paymentRepo from "./payment.repository";
import * as clientRepo from "@/modules/clients/client.repository";
import * as invoiceRepo from "@/modules/invoices/invoice.repository";
import * as userRepo from "@/modules/users/user.repository";
import * as settingsRepo from "@/modules/settings/settings.repository";
import {
  assertCompanyAccount,
  createAutoMovement,
  deleteLinkedMovements,
  isCompanyAccount,
  listLinkedMovements,
  removeMovement,
} from "@/modules/money/money.service";
import { changeInvoiceStatus } from "@/modules/invoices/invoice.service";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import {
  archivePayment,
  changePaymentStatus,
  computeTaxSetAside,
  createPayment,
  getPayment,
  getPaymentsTotal,
  listPayments,
  markInvoicePaidWithPayment,
  receiveExpectedPayment,
  registerInvoicePayment,
  updatePayment,
} from "./payment.service";
import type { PaginatedPayments, PaymentData } from "./payment.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function payment(over: Partial<PaymentData> = {}): PaymentData {
  return {
    id: "p1",
    clientId: "c1",
    invoiceId: null,
    projectId: null,
    amount: 100,
    currency: "EUR",
    method: PaymentMethod.bank_transfer,
    status: PaymentStatus.expected,
    paymentDate: null,
    expectedDate: null,
    notes: null,
    moneyMovementId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(clientRepo.exists).mockResolvedValue(true);
});

describe("createPayment", () => {
  it("member non può creare", async () => {
    await expect(
      createPayment(member, { clientId: "c1", amount: 100 }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("amount <= 0 rifiutato", async () => {
    await expect(
      createPayment(owner, { clientId: "c1", amount: 0 }),
    ).rejects.toThrow();
  });

  it("pagamento senza fattura (expected) è valido, nessun movimento", async () => {
    vi.mocked(paymentRepo.create).mockResolvedValue(payment());
    vi.mocked(paymentRepo.findById).mockResolvedValue(payment());
    await createPayment(owner, { clientId: "c1", amount: 100 });
    expect(createAutoMovement).not.toHaveBeenCalled();
  });

  it("received con fattura: movimento sul conto default del socio", async () => {
    const p = payment({ status: PaymentStatus.received, invoiceId: "inv1" });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "inv1",
      number: "MR-2025-001",
      issuedByUserId: "o1",
      totalAmount: 100,
      status: "issued",
    } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue({
      defaultMoneyAccountId: "acc1",
    } as never);
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(100);

    await createPayment(owner, {
      clientId: "c1",
      invoiceId: "inv1",
      amount: 100,
      status: "received",
    });

    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        fromAccountId: null,
        toAccountId: "acc1",
        paymentId: "p1",
        invoiceId: "inv1",
      }),
      expect.anything(),
    );
    expect(invoiceRepo.setPaidAmount).toHaveBeenCalledWith(
      "inv1",
      100,
      "paid",
      expect.anything(),
    );
  });

  it("pagamento parziale: la fattura resta 'issued' (niente partially_paid)", async () => {
    const p = payment({ status: PaymentStatus.received, invoiceId: "inv1", amount: 40 });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "inv1",
      number: "MR-2025-002",
      issuedByUserId: "o1",
      totalAmount: 100,
      status: "issued",
    } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue({
      defaultMoneyAccountId: "acc1",
    } as never);
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(40);

    await createPayment(owner, {
      clientId: "c1",
      invoiceId: "inv1",
      amount: 40,
      status: "received",
    });

    expect(invoiceRepo.setPaidAmount).toHaveBeenCalledWith(
      "inv1",
      40,
      "issued",
      expect.anything(),
    );
  });

  it("received senza conto default e senza override → ValidationError", async () => {
    const p = payment({ status: PaymentStatus.received });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    await expect(
      createPayment(owner, { clientId: "c1", amount: 100, status: "received" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("received con conto scelto manualmente", async () => {
    const p = payment({ status: PaymentStatus.received });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    await createPayment(owner, {
      clientId: "c1",
      amount: 100,
      status: "received",
      toAccountId: "accX",
    });
    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ toAccountId: "accX" }),
      expect.anything(),
    );
  });

  it("conto scelto manualmente ma personale → rifiutato (trattato come inesistente)", async () => {
    vi.mocked(assertCompanyAccount).mockRejectedValueOnce(
      new NotFoundError("Conto non trovato"),
    );
    await expect(
      createPayment(owner, {
        clientId: "c1",
        amount: 100,
        status: "received",
        toAccountId: "personale1",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(createAutoMovement).not.toHaveBeenCalled();
  });

  it("fattura dell'azienda: il conto predefinito è quello aziendale, non quello del profilo", async () => {
    const p = payment({ status: PaymentStatus.received, invoiceId: "inv1" });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "inv1",
      number: "FT-2026-001",
      issuedByUserId: "o1",
      numberingScope: "organization",
      totalAmount: 100,
      status: "issued",
    } as never);
    vi.mocked(settingsRepo.read).mockResolvedValue({
      companyDefaultMoneyAccountId: "accAzienda",
    } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue({
      defaultMoneyAccountId: "accSocio",
    } as never);
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(100);

    await createPayment(owner, {
      clientId: "c1",
      invoiceId: "inv1",
      amount: 100,
      status: "received",
    });

    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ toAccountId: "accAzienda" }),
      expect.anything(),
    );
  });

  it("conto default del socio è personale: trattato come nessun default, non come errore diverso", async () => {
    const p = payment({ status: PaymentStatus.received, invoiceId: "inv1" });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "inv1",
      number: "MR-2025-003",
      issuedByUserId: "o1",
      totalAmount: 100,
      status: "issued",
    } as never);
    vi.mocked(userRepo.getProfile).mockResolvedValue({
      defaultMoneyAccountId: "personale1",
    } as never);
    vi.mocked(isCompanyAccount).mockResolvedValueOnce(false);

    await expect(
      createPayment(owner, {
        clientId: "c1",
        invoiceId: "inv1",
        amount: 100,
        status: "received",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(createAutoMovement).not.toHaveBeenCalled();
  });
});

describe("updatePayment", () => {
  it("aggiorna i campi non monetari, non tocca l'importo", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(payment());
    await updatePayment(owner, "p1", { notes: "Acconto", method: "cash" });
    const arg = vi.mocked(paymentRepo.update).mock.calls[0][1] as Record<
      string,
      unknown
    >;
    expect(arg.notes).toBe("Acconto");
    expect(arg.method).toBe("cash");
    expect(arg.amount).toBeUndefined();
  });

  it("incasso inesistente → errore", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(null);
    await expect(updatePayment(owner, "x", {})).rejects.toThrow();
  });

  it("inoltra expectedUpdatedAt al repository (concorrenza ottimistica)", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(payment());
    const token = new Date("2026-01-01T10:00:00.000Z");
    await updatePayment(owner, "p1", { notes: "Acconto", expectedUpdatedAt: token.toISOString() });
    expect(paymentRepo.update).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({ notes: "Acconto" }),
      token,
    );
  });

  it("token di concorrenza ormai vecchio (repo in Conflict) → ConflictError", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(payment());
    vi.mocked(paymentRepo.update).mockRejectedValueOnce(
      new ConflictError("Pagamento modificato da un altro utente: ricarica la pagina"),
    );
    await expect(
      updatePayment(owner, "p1", { notes: "x", expectedUpdatedAt: new Date().toISOString() }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("updatePayment importo", () => {
  it("cambio importo su incasso ricevuto: sostituisce il movimento", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(
      payment({
        status: PaymentStatus.received,
        amount: 100,
        moneyMovementId: "mvOld",
      }),
    );
    await updatePayment(owner, "p1", { amount: 150 });
    expect(removeMovement).toHaveBeenCalledWith(owner, "mvOld", expect.anything());
    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ amount: 150, toAccountId: "acc1", paymentId: "p1" }),
      expect.anything(),
    );
    expect(paymentRepo.setMovementId).toHaveBeenCalledWith(
      "p1",
      "mv2",
      expect.anything(),
    );
  });

  it("importo invariato: nessun tocco al movimento", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(
      payment({
        status: PaymentStatus.received,
        amount: 100,
        moneyMovementId: "mvOld",
      }),
    );
    await updatePayment(owner, "p1", { amount: 100, notes: "X" });
    expect(removeMovement).not.toHaveBeenCalled();
    expect(createAutoMovement).not.toHaveBeenCalled();
  });
});

describe("changePaymentStatus", () => {
  it("transizione verso failed registra un evento timeline dedicato", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(
      payment({ status: PaymentStatus.expected }),
    );
    await changePaymentStatus(owner, "p1", { status: "failed" });
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "payment_status_changed" }),
    );
  });

  it("transizione verso received non duplica l'evento (usa payment_received)", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(
      payment({ status: PaymentStatus.expected }),
    );
    await changePaymentStatus(owner, "p1", {
      status: "received",
      toAccountId: "accX",
    });
    expect(recordTimelineEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "payment_status_changed" }),
    );
  });
});

describe("getPaymentsTotal", () => {
  it("richiede permesso e somma gli importi rispettando i filtri passati", async () => {
    await expect(getPaymentsTotal(member, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );

    vi.mocked(paymentRepo.sumAmount).mockResolvedValue(777.25);
    const total = await getPaymentsTotal(owner, { status: PaymentStatus.received });
    expect(total).toBe(777.25);
    expect(paymentRepo.sumAmount).toHaveBeenCalledWith(
      expect.objectContaining({ status: PaymentStatus.received }),
    );
  });
});

describe("listPayments", () => {
  it("richiede permesso e ottiene lista paginata", async () => {
    await expect(listPayments(member, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );

    const paginated: PaginatedPayments = {
      items: [],
      total: 0,
      page: 1,
      pageSize: 25,
    };
    vi.mocked(paymentRepo.list).mockResolvedValue(paginated);
    const result = await listPayments(owner, {});
    expect(result).toEqual(paginated);
    expect(paymentRepo.list).toHaveBeenCalled();
  });
});

describe("getPayment", () => {
  it("verifica permesso, pagamento inesistente e lettura", async () => {
    await expect(getPayment(member, "p1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );

    vi.mocked(paymentRepo.findById).mockResolvedValue(null);
    await expect(getPayment(owner, "p1")).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const p = payment();
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    const result = await getPayment(owner, "p1");
    expect(result).toEqual(p);
    expect(paymentRepo.findById).toHaveBeenCalledWith("p1");
  });
});

describe("archivePayment", () => {
  it("member non può archiviare", async () => {
    await expect(archivePayment(member, "p1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("pagamento inesistente → NotFoundError", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(null);
    await expect(archivePayment(owner, "p1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("soft delete, movimenti rimossi, ricalcolo della fattura e audit nella stessa transazione", async () => {
    const p = payment({ invoiceId: "inv1", moneyMovementId: "mv1" });
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(0);
    vi.mocked(invoiceRepo.findById).mockResolvedValue({
      id: "inv1",
      totalAmount: 100,
      status: "paid",
    } as never);

    await archivePayment(owner, "p1");

    expect(paymentRepo.softDelete).toHaveBeenCalledWith("p1", expect.anything());
    expect(deleteLinkedMovements).toHaveBeenCalledWith(
      owner,
      { paymentId: "p1" },
      { movementId: "mv1" },
      expect.anything(),
    );
    expect(invoiceRepo.setPaidAmount).toHaveBeenCalledWith(
      "inv1",
      0,
      "issued",
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payment.deleted",
        entityId: "p1",
        before: expect.objectContaining({ amount: 100, currency: "EUR", invoiceId: "inv1" }),
        after: { removedMovementIds: ["mv1"] },
      }),
      expect.anything(),
    );
  });

  it("pagamento senza fattura: soft delete senza ricalcolo", async () => {
    const p = payment({ invoiceId: null });
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);

    await archivePayment(owner, "p1");

    expect(paymentRepo.softDelete).toHaveBeenCalledWith("p1", expect.anything());
    expect(invoiceRepo.setPaidAmount).not.toHaveBeenCalled();
  });
});

describe("registerInvoicePayment", () => {
  function fattura(over: Record<string, unknown> = {}) {
    return {
      id: "inv1",
      clientId: "c9",
      projectId: "pr1",
      number: "FT-2026-001",
      issuedByUserId: "o1",
      status: "issued",
      totalAmount: 1000,
      paidAmount: 400,
      ...over,
    } as never;
  }

  it("l'incasso nasce ricevuto, con cliente e progetto della fattura", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(fattura());
    const p = payment({ status: PaymentStatus.received, invoiceId: "inv1", amount: 600 });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(1000);

    await registerInvoicePayment(owner, "inv1", { amount: "600", toAccountId: "acc1" });

    expect(paymentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: "c9",
        invoiceId: "inv1",
        projectId: "pr1",
        amount: 600,
        status: PaymentStatus.received,
      }),
    );
    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ toAccountId: "acc1", amount: 600 }),
      expect.anything(),
    );
  });

  it("non accetta più del residuo: niente incasso né movimento", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(fattura());

    await expect(
      registerInvoicePayment(owner, "inv1", { amount: "600.01", toAccountId: "acc1" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(paymentRepo.create).not.toHaveBeenCalled();
  });

  it.each(["paid", "cancelled"])("una fattura %s non riceve altri incassi", async (status) => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(fattura({ status }));

    await expect(
      registerInvoicePayment(owner, "inv1", { amount: "10", toAccountId: "acc1" }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    expect(paymentRepo.create).not.toHaveBeenCalled();
  });

  it("member non può registrare incassi", async () => {
    await expect(
      registerInvoicePayment(member, "inv1", { amount: "10" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(invoiceRepo.findById).not.toHaveBeenCalled();
  });

  it("fattura inesistente o archiviata: NotFound", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(null);
    await expect(
      registerInvoicePayment(owner, "nope", { amount: "10" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("receiveExpectedPayment", () => {
  const atteso = () =>
    payment({ id: "p9", status: PaymentStatus.expected, invoiceId: "inv1", amount: 600, clientId: "c9" });
  function fattura(over: Record<string, unknown> = {}) {
    return {
      id: "inv1",
      number: "FT-2026-001",
      issuedByUserId: "o1",
      status: "issued",
      totalAmount: 1000,
      paidAmount: 400,
      ...over,
    } as never;
  }

  it("lo stesso incasso diventa ricevuto: data, movimento sul conto e pagato della fattura", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(atteso());
    vi.mocked(invoiceRepo.findById).mockResolvedValue(fattura());
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(1000);

    await receiveExpectedPayment(owner, "p9", { toAccountId: "acc1", paymentDate: "2026-10-05" });

    expect(paymentRepo.markExpectedReceived).toHaveBeenCalledWith(
      "p9",
      { paymentDate: new Date("2026-10-05"), updatedById: "o1" },
      expect.anything(),
    );
    expect(paymentRepo.create).not.toHaveBeenCalled();
    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ paymentId: "p9", toAccountId: "acc1", amount: 600, invoiceId: "inv1" }),
      expect.anything(),
    );
    expect(invoiceRepo.setPaidAmount).toHaveBeenCalledWith("inv1", 1000, "paid", expect.anything());
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "payment_received", entityId: "p9" }),
    );
  });

  it.each([PaymentStatus.received, PaymentStatus.cancelled])(
    "un incasso %s non si conferma",
    async (status) => {
      vi.mocked(paymentRepo.findById).mockResolvedValue(payment({ status }));
      await expect(
        receiveExpectedPayment(owner, "p1", { toAccountId: "acc1" }),
      ).rejects.toBeInstanceOf(InvalidStateTransitionError);
      expect(createAutoMovement).not.toHaveBeenCalled();
    },
  );

  // Il saldo registrato a parte ha già chiuso la fattura: confermare anche
  // l'atteso conterebbe due volte gli stessi soldi.
  it.each([
    ["fattura già pagata", { status: "paid", paidAmount: 1000 }, InvalidStateTransitionError],
    ["oltre il residuo", { paidAmount: 700 }, ValidationError],
  ] as const)("%s: nessuna scrittura", async (_caso, over, errore) => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(atteso());
    vi.mocked(invoiceRepo.findById).mockResolvedValue(fattura(over));

    await expect(
      receiveExpectedPayment(owner, "p9", { toAccountId: "acc1" }),
    ).rejects.toBeInstanceOf(errore);
    expect(paymentRepo.markExpectedReceived).not.toHaveBeenCalled();
    expect(createAutoMovement).not.toHaveBeenCalled();
  });

  it("senza conto l'input non è valido e non si scrive nulla", async () => {
    await expect(receiveExpectedPayment(owner, "p9", {})).rejects.toThrow();
    expect(paymentRepo.findById).not.toHaveBeenCalled();
  });

  it("member non può confermare incassi", async () => {
    await expect(
      receiveExpectedPayment(member, "p9", { toAccountId: "acc1" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("computeTaxSetAside", () => {
  const conBollo = { totalAmount: 1000, marcaDaBolloApplied: true, marcaDaBolloAmount: 2 };

  // Attesi scritti a mano: base × % (arrotondato al centesimo).
  it.each([
    ["acconto, bollo escluso: toglie la quota proporzionale", { amount: 400, invoice: conBollo }, 79.84],
    ["saldo a pieno, bollo escluso: totale − bollo", { amount: 1000, invoice: conBollo }, 199.6],
    ["bollo incluso: base = incassato", { amount: 400, invoice: conBollo, includeMarcaDaBollo: true }, 80],
    [
      "fattura senza bollo applicato",
      { amount: 400, invoice: { ...conBollo, marcaDaBolloApplied: false } },
      80,
    ],
    ["incasso senza fattura: base = incassato", { amount: 400 }, 80],
  ])("20%% su %s", (_caso, input, atteso) => {
    expect(computeTaxSetAside({ taxPercent: 20, ...input })).toBe(atteso);
  });
});

describe("accantonamento tasse sull'incasso", () => {
  const conFattura = (over: Record<string, unknown> = {}) =>
    ({
      id: "inv1",
      clientId: "c1",
      number: "FT-2026-007",
      issuedByUserId: "o1",
      status: "issued",
      totalAmount: 1000,
      paidAmount: 0,
      marcaDaBolloApplied: true,
      marcaDaBolloAmount: 2,
      ...over,
    }) as never;

  function incassoRicevuto(amount: number, over: Partial<PaymentData> = {}) {
    const p = payment({ status: PaymentStatus.received, invoiceId: "inv1", amount, ...over });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(amount);
    return p;
  }

  it("acconto con bollo escluso: oltre all'entrata, il trasferimento verso il conto tasse nella stessa transazione", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(conFattura());
    incassoRicevuto(400);

    await registerInvoicePayment(owner, "inv1", {
      amount: "400",
      toAccountId: "acc1",
      taxPercent: "20",
      taxAccountId: "accTasse",
    });

    expect(assertCompanyAccount).toHaveBeenCalledWith("accTasse");
    expect(createAutoMovement).toHaveBeenCalledTimes(2);
    expect(createAutoMovement).toHaveBeenLastCalledWith(
      owner,
      {
        fromAccountId: "acc1",
        toAccountId: "accTasse",
        amount: 79.84,
        paymentId: "p1",
        invoiceId: "inv1",
        clientId: "c1",
        reason: "Accantonamento tasse 20% – FT-2026-007",
      },
      expect.anything(),
    );
  });

  it("l'audit payment.created ricorda l'accantonamento", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(conFattura());
    incassoRicevuto(400);

    await registerInvoicePayment(owner, "inv1", {
      amount: "400",
      toAccountId: "acc1",
      taxPercent: "20",
      taxAccountId: "accTasse",
      includeMarcaDaBollo: true,
    });

    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payment.created",
        after: expect.objectContaining({ taxSetAside: { accountId: "accTasse", amount: 80 } }),
      }),
    );
  });

  it.each([
    ["percentuale 0", { taxPercent: "0", taxAccountId: "accTasse" }],
    ["percentuale assente", { taxAccountId: "accTasse" }],
    ["conto assente", { taxPercent: "20" }],
    ["conto tasse uguale a quello di accredito", { taxPercent: "20", taxAccountId: "acc1" }],
  ])("%s: solo l'entrata, nessun accantonamento", async (_caso, tax) => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(conFattura());
    incassoRicevuto(400);

    await registerInvoicePayment(owner, "inv1", { amount: "400", toAccountId: "acc1", ...tax });

    expect(createAutoMovement).toHaveBeenCalledTimes(1);
  });

  it("conto tasse personale: rifiutato prima di scrivere l'incasso", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(conFattura());
    vi.mocked(assertCompanyAccount).mockResolvedValueOnce().mockRejectedValueOnce(
      new NotFoundError("Conto non trovato"),
    );

    await expect(
      registerInvoicePayment(owner, "inv1", {
        amount: "400",
        toAccountId: "acc1",
        taxPercent: "20",
        taxAccountId: "personale1",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(paymentRepo.create).not.toHaveBeenCalled();
    expect(createAutoMovement).not.toHaveBeenCalled();
  });

  it("percentuale oltre 100: input non valido", async () => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(conFattura());
    await expect(
      registerInvoicePayment(owner, "inv1", {
        amount: "400",
        toAccountId: "acc1",
        taxPercent: "101",
        taxAccountId: "accTasse",
      }),
    ).rejects.toThrow();
    expect(paymentRepo.create).not.toHaveBeenCalled();
  });

  it("incasso atteso confermato: l'accantonamento si calcola sull'importo atteso", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(
      payment({ id: "p9", status: PaymentStatus.expected, invoiceId: "inv1", amount: 500, clientId: "c9" }),
    );
    vi.mocked(invoiceRepo.findById).mockResolvedValue(conFattura({ marcaDaBolloApplied: false }));
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(500);

    await receiveExpectedPayment(owner, "p9", {
      toAccountId: "acc1",
      taxPercent: "10",
      taxAccountId: "accTasse",
    });

    expect(createAutoMovement).toHaveBeenLastCalledWith(
      owner,
      expect.objectContaining({ fromAccountId: "acc1", toAccountId: "accTasse", amount: 50, paymentId: "p9" }),
      expect.anything(),
    );
  });

  it("cambio importo: l'accantonamento si ricrea in proporzione, sugli stessi conti", async () => {
    vi.mocked(paymentRepo.findById).mockResolvedValue(
      payment({ status: PaymentStatus.received, amount: 400, moneyMovementId: "mvOld" }),
    );
    vi.mocked(listLinkedMovements).mockResolvedValueOnce([
      { id: "mvOld", fromAccountId: null, toAccountId: "acc1", amount: 400 },
      {
        id: "mvTax",
        fromAccountId: "acc1",
        toAccountId: "accTasse",
        amount: 80,
        invoiceId: "inv1",
        clientId: "c1",
        projectId: null,
        reason: "Accantonamento tasse 20% – FT-2026-007",
      },
    ] as never);

    await updatePayment(owner, "p1", { amount: 250 });

    expect(removeMovement).toHaveBeenCalledWith(owner, "mvOld", expect.anything());
    expect(removeMovement).toHaveBeenCalledWith(owner, "mvTax", expect.anything());
    expect(createAutoMovement).toHaveBeenLastCalledWith(
      owner,
      expect.objectContaining({
        fromAccountId: "acc1",
        toAccountId: "accTasse",
        amount: 50,
        paymentId: "p1",
        reason: "Accantonamento tasse 20% – FT-2026-007",
      }),
      expect.anything(),
    );
  });
});

describe("markInvoicePaidWithPayment", () => {
  const fattura = (over: Record<string, unknown> = {}) =>
    ({
      id: "inv1",
      clientId: "c1",
      projectId: null,
      number: "FT-2026-007",
      issuedByUserId: "o1",
      status: "issued",
      totalAmount: 1000,
      paidAmount: 0,
      marcaDaBolloApplied: true,
      marcaDaBolloAmount: 2,
      ...over,
    }) as never;

  beforeEach(() => {
    vi.mocked(invoiceRepo.findById).mockResolvedValue(fattura());
    const p = payment({ status: PaymentStatus.received, invoiceId: "inv1", amount: 1000 });
    vi.mocked(paymentRepo.create).mockResolvedValue(p);
    vi.mocked(paymentRepo.findById).mockResolvedValue(p);
    vi.mocked(paymentRepo.sumReceivedForInvoice).mockResolvedValue(1000);
  });

  it("segna pagata e poi registra l'incasso del residuo con l'accantonamento agganciato", async () => {
    await markInvoicePaidWithPayment(owner, "inv1", {
      createPayment: "1",
      toAccountId: "acc1",
      taxPercent: "20",
      taxAccountId: "accTasse",
    });

    expect(changeInvoiceStatus).toHaveBeenCalledWith(owner, "inv1", { status: "paid" });
    expect(paymentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 1000, status: PaymentStatus.received, invoiceId: "inv1" }),
    );
    // Saldo con bollo escluso: (1000 − 2) × 20%.
    expect(createAutoMovement).toHaveBeenLastCalledWith(
      owner,
      expect.objectContaining({ toAccountId: "accTasse", amount: 199.6, paymentId: "p1" }),
      expect.anything(),
    );
    expect(vi.mocked(changeInvoiceStatus).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(paymentRepo.create).mock.invocationCallOrder[0],
    );
  });

  it.each([
    ["senza pagamento automatico", { createPayment: "", toAccountId: "acc1" }],
    ["senza conto", { createPayment: "1", toAccountId: "" }],
  ])("%s: solo il cambio di stato, nessun movimento", async (_caso, input) => {
    await markInvoicePaidWithPayment(owner, "inv1", input);

    expect(changeInvoiceStatus).toHaveBeenCalledOnce();
    expect(paymentRepo.create).not.toHaveBeenCalled();
    expect(createAutoMovement).not.toHaveBeenCalled();
  });

  it("conto sbagliato: la fattura non viene segnata pagata", async () => {
    vi.mocked(assertCompanyAccount).mockRejectedValueOnce(new NotFoundError("Conto non trovato"));

    await expect(
      markInvoicePaidWithPayment(owner, "inv1", { createPayment: "1", toAccountId: "personale1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(changeInvoiceStatus).not.toHaveBeenCalled();
  });

  it("member non può segnare pagata", async () => {
    await expect(
      markInvoicePaidWithPayment(member, "inv1", { createPayment: "1", toAccountId: "acc1" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(changeInvoiceStatus).not.toHaveBeenCalled();
  });
});
