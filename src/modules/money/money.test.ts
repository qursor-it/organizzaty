import { describe, it, expect, vi, beforeEach } from "vitest";
import { MoneyAccountType, Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { accountBalance } from "./money.balance";

vi.mock("./money.repository");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
// $transaction esegue subito il callback passando il mock stesso come tx
// (stesso pattern di payment.test.ts) — evita di aprire una transazione
// reale quando persistMovement/deleteMovement girano standalone.
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});

import * as moneyRepo from "./money.repository";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import {
  createAccount,
  createMovement,
  createAutoMovement,
  deactivateAccount,
  deleteMovement,
  getAccount,
  getAccountStatement,
  getMovement,
  getMovementsTotals,
  listAccounts,
  listMovements,
  updateAccount,
} from "./money.service";
import type {
  MoneyAccountData,
  MoneyMovementData,
  MoneyMovementListItem,
} from "./money.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function account(over: Partial<MoneyAccountData> = {}): MoneyAccountData {
  return {
    id: "a1",
    name: "Conto aziendale",
    type: MoneyAccountType.company_account,
    currency: "EUR",
    initialBalance: 0,
    isActive: true,
    notes: null,
    ownerUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

function movement(over: Partial<MoneyMovementData> = {}): MoneyMovementData {
  return {
    id: "mv1",
    fromAccountId: null,
    toAccountId: "a1",
    clientId: null,
    projectId: null,
    invoiceId: null,
    paymentId: null,
    expenseId: null,
    personalInvoiceId: null,
    amount: 100,
    currency: "EUR",
    movementDate: new Date(),
    reason: null,
    notes: null,
    createdById: "o1",
    createdAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

/**
 * Riga dell'elenco movimenti: la proiezione del repository porta anche la
 * fattura collegata e il nome del cliente controparte (money.counterpart.ts).
 */
function listItem(
  over: Partial<MoneyMovementListItem> = {},
): MoneyMovementListItem {
  const m = movement();
  return {
    id: m.id,
    fromAccountId: m.fromAccountId,
    toAccountId: m.toAccountId,
    amount: m.amount,
    movementDate: m.movementDate,
    reason: m.reason,
    paymentId: m.paymentId,
    expenseId: m.expenseId,
    invoiceId: m.invoiceId,
    clientId: m.clientId,
    invoice: null,
    clientName: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(moneyRepo.accountExists).mockResolvedValue(true);
  // Default: ogni id risolve a un conto aziendale (findAccountById filtra i
  // personali a monte, nel repository reale) — i test della guardia
  // sovrascrivono questo mock per simulare un id personale.
  vi.mocked(moneyRepo.findAccountById).mockResolvedValue(account());
  vi.mocked(moneyRepo.createMovement).mockImplementation(
    async (d) => movement(d as Partial<MoneyMovementData>),
  );
});

// --- Saldo (funzione pura) ---
describe("accountBalance", () => {
  it("considera il saldo iniziale", () => {
    expect(accountBalance(500, 0, 0)).toBe(500);
  });
  it("un'entrata aumenta il saldo", () => {
    expect(accountBalance(0, 100, 0)).toBe(100);
  });
  it("un'uscita diminuisce il saldo", () => {
    expect(accountBalance(200, 0, 50)).toBe(150);
  });
  it("trasferimento: entrate e uscite combinate", () => {
    expect(accountBalance(1000, 300, 450)).toBe(850);
  });
  it("arrotonda a 2 decimali", () => {
    expect(accountBalance(0.1, 0.2, 0)).toBe(0.3);
  });
});

// --- Permessi ---
describe("permessi money (solo owner/admin)", () => {
  it("member non può creare conto", async () => {
    await expect(
      createAccount(member, { name: "X" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
  it("member non può listare conti", async () => {
    await expect(listAccounts(member)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
  it("member non può creare movimento", async () => {
    await expect(
      createMovement(member, { toAccountId: "a1", amount: 10 }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

// --- Validazioni critiche movimenti ---
describe("createMovement — validazioni", () => {
  it("amount <= 0 rifiutato", async () => {
    await expect(
      createMovement(owner, { toAccountId: "a1", amount: 0 }),
    ).rejects.toThrow();
  });

  it("senza from e senza to rifiutato", async () => {
    await expect(
      createMovement(owner, { amount: 100 }),
    ).rejects.toThrow();
  });

  it("from == to rifiutato", async () => {
    await expect(
      createMovement(owner, { fromAccountId: "a1", toAccountId: "a1", amount: 100 }),
    ).rejects.toThrow();
  });

  it("conto inesistente rifiutato", async () => {
    vi.mocked(moneyRepo.accountExists).mockResolvedValue(false);
    await expect(
      createMovement(owner, { toAccountId: "x", amount: 100 }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("conto personale rifiutato come se non esistesse (movimento manuale è solo aziendale)", async () => {
    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(null);
    await expect(
      createMovement(owner, { toAccountId: "personale1", amount: 100 }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(moneyRepo.createMovement).not.toHaveBeenCalled();
  });

  it("entrata valida: crea movimento e scrive audit", async () => {
    const mv = await createMovement(owner, { toAccountId: "a1", amount: 100 });
    expect(mv.amount).toBe(100);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "money_movement.created" }),
      expect.anything(),
    );
  });

  it("trasferimento valido tra due conti", async () => {
    const mv = await createMovement(owner, {
      fromAccountId: "a1",
      toAccountId: "a2",
      amount: 250,
    });
    expect(mv.amount).toBe(250);
  });
});

describe("createAccount", () => {
  it("owner crea con audit", async () => {
    vi.mocked(moneyRepo.createAccount).mockResolvedValue(account());
    const a = await createAccount(owner, { name: "Cassa" });
    expect(a.id).toBe("a1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "money_account.created" }),
    );
  });
});

describe("deleteMovement", () => {
  it("soft delete con audit money_movement.deleted", async () => {
    vi.mocked(moneyRepo.findMovementById).mockResolvedValue(movement());
    vi.mocked(moneyRepo.softDeleteMovement).mockResolvedValue(
      movement({ deletedAt: new Date() }),
    );
    await deleteMovement(owner, "mv1");
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "money_movement.deleted" }),
      expect.anything(),
    );
  });

  it("movimento inesistente → NotFound", async () => {
    vi.mocked(moneyRepo.findMovementById).mockResolvedValue(null);
    await expect(deleteMovement(owner, "x")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("getMovementsTotals", () => {
  it("richiede permesso e calcola entrate e uscite separatamente", async () => {
    await expect(getMovementsTotals(member, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );

    vi.mocked(moneyRepo.sumMovementsTotals).mockResolvedValue({
      income: 500,
      expense: 200,
    });
    const totals = await getMovementsTotals(owner, {});
    expect(totals).toEqual({ income: 500, expense: 200 });
  });
});

// --- getAccount ---
describe("getAccount", () => {
  it("verifica permesso, conto inesistente e lettura con saldo calcolato", async () => {
    await expect(getAccount(member, "a1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );

    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(null);
    await expect(getAccount(owner, "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );

    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(account({ initialBalance: 500 }));
    vi.mocked(moneyRepo.computeBalance).mockResolvedValue(750);
    const result = await getAccount(owner, "a1");
    expect(result.balance).toBe(750);
    expect(result.id).toBe("a1");
  });
});

// --- updateAccount ---
describe("updateAccount", () => {
  it("member non può aggiornare un conto", async () => {
    await expect(
      updateAccount(member, "a1", { name: "Nuovo nome" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("conto inesistente → NotFoundError", async () => {
    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(null);
    await expect(
      updateAccount(owner, "missing", { name: "X" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("owner aggiorna con audit before/after", async () => {
    const before = account({ name: "Vecchio" });
    const after = account({ name: "Nuovo" });
    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(before);
    vi.mocked(moneyRepo.updateAccount).mockResolvedValue(after);
    const result = await updateAccount(owner, "a1", { name: "Nuovo" });
    expect(result.name).toBe("Nuovo");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "money_account.updated",
        before,
        after,
      }),
    );
  });
});

// --- deactivateAccount ---
describe("deactivateAccount", () => {
  it("member non può disattivare un conto", async () => {
    await expect(
      deactivateAccount(member, "a1"),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("conto inesistente → NotFoundError", async () => {
    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(null);
    await expect(
      deactivateAccount(owner, "missing"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("owner disattiva con audit", async () => {
    const before = account();
    const after = account({ isActive: false, deletedAt: new Date("2026-06-01") });
    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(before);
    vi.mocked(moneyRepo.deactivateAccount).mockResolvedValue(after);
    const result = await deactivateAccount(owner, "a1");
    expect(result.isActive).toBe(false);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "money_account.updated" }),
    );
  });
});

// --- getMovement ---
describe("getMovement", () => {
  it("verifica permesso, lettura e movimento inesistente (→ null)", async () => {
    await expect(getMovement(member, "mv1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );

    vi.mocked(moneyRepo.findMovementById).mockResolvedValue(movement());
    const result = await getMovement(owner, "mv1");
    expect(result?.id).toBe("mv1");

    vi.mocked(moneyRepo.findMovementById).mockResolvedValue(null);
    const missing = await getMovement(owner, "missing");
    expect(missing).toBeNull();
  });
});

// --- listMovements ---
describe("listMovements", () => {
  it("richiede permesso e ottiene la lista paginata", async () => {
    await expect(listMovements(member, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );

    vi.mocked(moneyRepo.listMovements).mockResolvedValue({
      items: [listItem()],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    const result = await listMovements(owner, {});
    expect(result.items).toHaveLength(1);
    expect(result.total).toBe(1);
  });
});

// --- createAutoMovement ---
describe("createAutoMovement", () => {
  it("crea un movimento automatico senza richiedere permessi", async () => {
    const mv = await createAutoMovement(member, {
      toAccountId: "a1",
      amount: 500,
    });
    expect(mv.amount).toBe(500);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "money_movement.created" }),
      expect.anything(),
    );
  });

  it("movimento automatico con tutte le referenze", async () => {
    const mv = await createAutoMovement(owner, {
      toAccountId: "a1",
      amount: 200,
      clientId: "c1",
      projectId: "p1",
      invoiceId: "inv1",
      paymentId: "pay1",
    });
    expect(mv.amount).toBe(200);
  });

  it("validazioni si applicano anche ai movimenti automatici", async () => {
    await expect(
      createAutoMovement(owner, {
        amount: 0,
      }),
    ).rejects.toThrow();
  });
});

// --- createMovement con clientId (branch timeline) ---
describe("createMovement — timeline con clientId", () => {
  it("con clientId registra evento timeline", async () => {
    const { recordTimelineEvent } = await import("@/modules/timeline/timeline.service");
    await createMovement(owner, {
      toAccountId: "a1",
      amount: 100,
      clientId: "c1",
    });
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: "MoneyMovement",
        type: "money_movement_created",
        clientId: "c1",
      }),
    );
  });

  it("senza clientId non registra evento timeline", async () => {
    const { recordTimelineEvent } = await import("@/modules/timeline/timeline.service");
    vi.mocked(recordTimelineEvent).mockClear();
    await createMovement(owner, { toAccountId: "a1", amount: 100 });
    expect(recordTimelineEvent).not.toHaveBeenCalled();
  });
});

describe("getAccountStatement — estratto conto del modal", () => {
  function mesiFa(n: number): Date {
    const oggi = new Date();
    return new Date(Date.UTC(oggi.getUTCFullYear(), oggi.getUTCMonth() - n, 1));
  }

  function preparaConto(over: Partial<MoneyAccountData> = {}) {
    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(account(over));
    vi.mocked(moneyRepo.computeBalance).mockResolvedValue(500);
    vi.mocked(moneyRepo.sumMovementsTotals).mockResolvedValue({
      income: 800,
      expense: 300,
    });
    vi.mocked(moneyRepo.listMovements).mockResolvedValue({
      items: [listItem()],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    vi.mocked(moneyRepo.monthlyFlowsForAccount).mockResolvedValue([]);
    vi.mocked(moneyRepo.netFlowBefore).mockResolvedValue(0);
  }

  it("un member non può leggerlo", async () => {
    await expect(getAccountStatement(member, "a1", {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(moneyRepo.findAccountById).not.toHaveBeenCalled();
  });

  it("conto inesistente → NotFound", async () => {
    vi.mocked(moneyRepo.findAccountById).mockResolvedValue(null);
    await expect(getAccountStatement(owner, "x", {})).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("restituisce saldo, totali e movimenti del conto", async () => {
    preparaConto();
    const st = await getAccountStatement(owner, "a1", {});
    expect(st.account.balance).toBe(500);
    expect(st.totals).toEqual({ income: 800, expense: 300 });
    expect(st.movements.total).toBe(1);
  });

  it("il conto lo decide la rotta: un accountId nella query non lo può cambiare", async () => {
    // Altrimenti dal modal di un conto si leggerebbero i movimenti di un altro.
    preparaConto();
    await getAccountStatement(owner, "a1", { accountId: "a2" });
    expect(moneyRepo.listMovements).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: "a1" }),
    );
    expect(moneyRepo.sumMovementsTotals).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: "a1" }),
    );
  });

  it("la ricerca vale anche per totali e grafico, non solo per l'elenco", async () => {
    preparaConto();
    await getAccountStatement(owner, "a1", { search: "affitto" });
    expect(moneyRepo.sumMovementsTotals).toHaveBeenCalledWith(
      expect.objectContaining({ search: "affitto" }),
    );
    expect(moneyRepo.monthlyFlowsForAccount).toHaveBeenCalledWith(
      "a1",
      expect.any(Date),
      expect.any(Date),
      "affitto",
    );
  });

  it("dodici mesi sempre presenti, anche quelli senza movimenti", async () => {
    preparaConto();
    const st = await getAccountStatement(owner, "a1", {});
    expect(st.monthly).toHaveLength(12);
    expect(st.monthly.every((m) => m.income === 0 && m.expense === 0)).toBe(true);
    // In ordine cronologico, l'ultimo è il mese corrente.
    const mesi = st.monthly.map((m) => m.month);
    expect([...mesi].sort()).toEqual(mesi);
    expect(mesi.at(-1)?.slice(0, 7)).toBe(new Date().toISOString().slice(0, 7));
  });

  it("il saldo mensile è progressivo e parte da com'era prima della finestra", async () => {
    // Senza il saldo pregresso la linea ripartirebbe da zero e racconterebbe
    // un conto che non esiste.
    preparaConto({ initialBalance: 100 });
    vi.mocked(moneyRepo.netFlowBefore).mockResolvedValue(400);
    vi.mocked(moneyRepo.monthlyFlowsForAccount).mockResolvedValue([
      { month: mesiFa(1), income: 200, expense: 50 },
      { month: mesiFa(0), income: 0, expense: 150 },
    ]);

    const st = await getAccountStatement(owner, "a1", {});
    const ultimi = st.monthly.slice(-3).map((m) => m.balance);
    // 100 + 400 = 500 prima della finestra, poi +150, poi −150.
    expect(ultimi).toEqual([500, 650, 500]);
  });

  it("i mesi con movimenti riportano entrate e uscite", async () => {
    preparaConto();
    vi.mocked(moneyRepo.monthlyFlowsForAccount).mockResolvedValue([
      { month: mesiFa(0), income: 120.5, expense: 20.25 },
    ]);
    const st = await getAccountStatement(owner, "a1", {});
    expect(st.monthly.at(-1)).toMatchObject({ income: 120.5, expense: 20.25 });
  });

  it("la finestra chiesta al repository copre dodici mesi fino a fine mese corrente", async () => {
    preparaConto();
    await getAccountStatement(owner, "a1", {});
    const [, from, to] = vi.mocked(moneyRepo.monthlyFlowsForAccount).mock.calls[0];
    const mesi =
      (to.getUTCFullYear() - from.getUTCFullYear()) * 12 +
      (to.getUTCMonth() - from.getUTCMonth());
    expect(mesi).toBe(12);
    expect(from.getUTCDate()).toBe(1);
    // Il saldo pregresso si misura esattamente all'inizio della finestra.
    expect(vi.mocked(moneyRepo.netFlowBefore).mock.calls[0][1]).toEqual(from);
  });
});
