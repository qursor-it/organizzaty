import { describe, it, expect, vi, beforeEach } from "vitest";
import { ExpenseStatus, Role } from "@/generated/prisma/client";
import {
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./expense.repository");
vi.mock("@/modules/projects/project.service", () => ({ assertProjectOfClient: vi.fn() }));
vi.mock("@/modules/money/money.service", () => ({
  createAutoMovement: vi.fn(() => Promise.resolve({ id: "mv2" })),
  removeMovement: vi.fn(() => Promise.resolve({})),
  deleteLinkedMovements: vi.fn(() => Promise.resolve(["mv1"])),
  // Default: ogni id è un conto aziendale valido — il test della guardia
  // sovrascrive questo mock per simulare un conto personale.
  assertCompanyAccount: vi.fn(() => Promise.resolve()),
}));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
  recordAudit: vi.fn(),
}));
// $transaction esegue subito il callback passando il mock stesso come tx
// (stesso pattern di payment.test.ts).
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});

import * as expenseRepo from "./expense.repository";
import { assertProjectOfClient } from "@/modules/projects/project.service";
import {
  assertCompanyAccount,
  createAutoMovement,
  deleteLinkedMovements,
  removeMovement,
} from "@/modules/money/money.service";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import {
  archiveExpense,
  changeExpenseStatus,
  createCategory,
  createExpense,
  getExpense,
  getExpensesByCategory,
  getExpensesTotal,
  getPendingExpensesForFixedCosts,
  listCategories,
  listExpenses,
  listSuppliers,
  markGeneratedExpensePaid,
  updateCategory,
  updateExpense,
} from "./expense.service";
import type { ExpenseData } from "./expense.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function expense(over: Partial<ExpenseData> = {}): ExpenseData {
  return {
    id: "e1",
    description: "Hosting",
    categoryId: "cat1",
    amount: 50,
    currency: "EUR",
    status: ExpenseStatus.draft,
    expenseDate: new Date(),
    paidFromAccountId: null,
    projectId: null,
    clientId: null,
    supplierName: null,
    incurredByUserId: "o1",
    notes: null,
    moneyMovementId: null,
    fixedCostId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(expenseRepo.categoryExists).mockResolvedValue(true);
});

// Le azioni riservate a owner/admin sono tante ma il controllo è lo stesso
// requirePermission ripetuto per ognuna: un solo test con più assert basta a
// coprirle tutte, invece di un "member non può X" per ciascuna.
describe("permessi member — azioni riservate a owner/admin", () => {
  it("createExpense, getExpensesTotal, getExpensesByCategory, getPendingExpensesForFixedCosts, changeExpenseStatus e archiveExpense rifiutano il member", async () => {
    await expect(
      createExpense(member, { description: "X", categoryId: "cat1", amount: 10 }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getExpensesTotal(member, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getExpensesByCategory(member, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      getPendingExpensesForFixedCosts(member, ["fc1"]),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      changeExpenseStatus(member, "e1", { status: ExpenseStatus.paid }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(archiveExpense(member, "e1")).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(expenseRepo.softDelete).not.toHaveBeenCalled();
  });
});

describe("createExpense", () => {
  it("amount <= 0 rifiutato", async () => {
    await expect(
      createExpense(owner, { description: "X", categoryId: "cat1", amount: 0 }),
    ).rejects.toThrow();
  });

  it("senza categoria è valida (categoria opzionale)", async () => {
    vi.mocked(expenseRepo.create).mockResolvedValue(expense({ categoryId: null }));
    vi.mocked(expenseRepo.findById).mockResolvedValue(expense({ categoryId: null }));
    await createExpense(owner, { description: "X", amount: 10 });
    expect(expenseRepo.categoryExists).not.toHaveBeenCalled();
    expect(expenseRepo.create).toHaveBeenCalled();
  });

  it("categoria inesistente → NotFound", async () => {
    vi.mocked(expenseRepo.categoryExists).mockResolvedValue(false);
    await expect(
      createExpense(owner, { description: "X", categoryId: "zzz", amount: 10 }),
    ).rejects.toThrow();
  });

  it("draft: nessun movimento", async () => {
    vi.mocked(expenseRepo.create).mockResolvedValue(expense());
    vi.mocked(expenseRepo.findById).mockResolvedValue(expense());
    await createExpense(owner, {
      description: "Hosting",
      categoryId: "cat1",
      amount: 50,
    });
    expect(createAutoMovement).not.toHaveBeenCalled();
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "expense.created" }),
    );
  });

  it("l'audit della creazione registra il nome della spesa, non solo l'importo", async () => {
    // Senza descrizione e fornitore il registro mostra "Spesa clx8k2…": per
    // sapere quale spesa sia stata creata bisogna aprire l'entità.
    vi.mocked(expenseRepo.create).mockResolvedValue(
      expense({ description: "Hosting mensile", supplierName: "Aruba", amount: 89.9 }),
    );
    vi.mocked(expenseRepo.findById).mockResolvedValue(expense());

    await createExpense(owner, {
      description: "Hosting mensile",
      categoryId: "cat1",
      amount: 89.9,
    });

    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "expense.created",
        after: expect.objectContaining({
          description: "Hosting mensile",
          supplierName: "Aruba",
          amount: 89.9,
        }),
      }),
    );
  });

  it("paid senza conto → ValidationError", async () => {
    await expect(
      createExpense(owner, {
        description: "Hosting",
        categoryId: "cat1",
        amount: 50,
        status: "paid",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("paid con conto: movimento in uscita con expenseId", async () => {
    const paid = expense({ status: ExpenseStatus.paid, paidFromAccountId: "acc1" });
    vi.mocked(expenseRepo.create).mockResolvedValue(paid);
    vi.mocked(expenseRepo.findById).mockResolvedValue(paid);
    await createExpense(owner, {
      description: "Hosting",
      categoryId: "cat1",
      amount: 50,
      status: "paid",
      paidFromAccountId: "acc1",
    });
    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        fromAccountId: "acc1",
        toAccountId: null,
        expenseId: "e1",
      }),
      expect.anything(),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "expense.paid" }),
    );
  });

  it("paid con conto personale → rifiutato (le spese aziendali si pagano solo da conti aziendali)", async () => {
    vi.mocked(assertCompanyAccount).mockRejectedValueOnce(
      new NotFoundError("Conto non trovato"),
    );
    await expect(
      createExpense(owner, {
        description: "Hosting",
        categoryId: "cat1",
        amount: 50,
        status: "paid",
        paidFromAccountId: "personale1",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(createAutoMovement).not.toHaveBeenCalled();
  });
});

describe("updateExpense", () => {
  it("aggiorna i campi non monetari, non tocca importo né conto", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(expense());
    vi.mocked(expenseRepo.categoryExists).mockResolvedValue(true);
    await updateExpense(owner, "e1", {
      description: "Hosting annuale",
      categoryId: "cat1",
      supplierName: "OVH",
      expenseDate: "2026-06-01",
    });
    const arg = vi.mocked(expenseRepo.update).mock.calls[0][1] as Record<
      string,
      unknown
    >;
    expect(arg.description).toBe("Hosting annuale");
    expect(arg.categoryId).toBe("cat1");
    expect(arg.amount).toBeUndefined();
    expect(arg.paidFromAccountId).toBeUndefined();
  });

  it("categoria 'Nessuna' (vuota) azzera categoryId", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(expense());
    await updateExpense(owner, "e1", { description: "X", categoryId: "" });
    const arg = vi.mocked(expenseRepo.update).mock.calls[0][1] as Record<
      string,
      unknown
    >;
    expect(arg.categoryId).toBeNull();
  });

  it("spesa inesistente → errore", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(null);
    await expect(updateExpense(owner, "x", {})).rejects.toThrow();
  });
});

describe("updateExpense importo", () => {
  it("cambio importo su spesa pagata: sostituisce il movimento", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(
      expense({
        status: ExpenseStatus.paid,
        amount: 50,
        paidFromAccountId: "acc1",
        moneyMovementId: "mvOld",
      }),
    );
    await updateExpense(owner, "e1", { amount: 80 });
    expect(removeMovement).toHaveBeenCalledWith(owner, "mvOld", expect.anything());
    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ amount: 80, expenseId: "e1" }),
      expect.anything(),
    );
    expect(expenseRepo.setMovementId).toHaveBeenCalledWith(
      "e1",
      "mv2",
      expect.anything(),
    );
  });

  it("importo invariato: nessun tocco al movimento", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(
      expense({
        status: ExpenseStatus.paid,
        amount: 50,
        paidFromAccountId: "acc1",
        moneyMovementId: "mvOld",
      }),
    );
    await updateExpense(owner, "e1", { amount: 50, description: "X" });
    expect(removeMovement).not.toHaveBeenCalled();
    expect(createAutoMovement).not.toHaveBeenCalled();
  });
});

describe("getExpensesTotal", () => {
  it("somma gli importi rispettando i filtri passati", async () => {
    vi.mocked(expenseRepo.sumAmount).mockResolvedValue(333.1);
    const total = await getExpensesTotal(owner, { status: ExpenseStatus.paid });
    expect(total).toBe(333.1);
    expect(expenseRepo.sumAmount).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExpenseStatus.paid }),
    );
  });
});

describe("getExpensesByCategory", () => {
  it("inoltra il risultato del repository", async () => {
    vi.mocked(expenseRepo.sumAmountByCategory).mockResolvedValue([
      { categoryId: "cat1", amount: 100 },
      { categoryId: null, amount: 50 },
    ]);
    const result = await getExpensesByCategory(owner, {});
    expect(result).toEqual([
      { categoryId: "cat1", amount: 100 },
      { categoryId: null, amount: 50 },
    ]);
  });
});

describe("getPendingExpensesForFixedCosts", () => {
  it("inoltra gli id dei costi fissi al repository", async () => {
    vi.mocked(expenseRepo.listPendingByFixedCostIds).mockResolvedValue([
      expense({ fixedCostId: "fc1" }),
    ]);
    const pending = await getPendingExpensesForFixedCosts(owner, ["fc1", "fc2"]);
    expect(pending).toHaveLength(1);
    expect(expenseRepo.listPendingByFixedCostIds).toHaveBeenCalledWith([
      "fc1",
      "fc2",
    ]);
  });
});

describe("categorie e fornitori", () => {
  it("member non accede a nessuna delle operazioni sulle categorie", async () => {
    await expect(listCategories(member)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(createCategory(member, { name: "X" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(updateCategory(member, "c1", { name: "X" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listSuppliers(member)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner elenca le categorie", async () => {
    vi.mocked(expenseRepo.listCategories).mockResolvedValue([
      { id: "cat1", name: "Hosting" } as never,
    ]);
    await expect(listCategories(owner)).resolves.toHaveLength(1);
  });

  it("creare una categoria senza nome è rifiutato", async () => {
    await expect(createCategory(owner, { name: "  " })).rejects.toThrow();
    expect(expenseRepo.createCategory).not.toHaveBeenCalled();
  });

  it("il nome della categoria arriva ripulito al repository", async () => {
    vi.mocked(expenseRepo.createCategory).mockResolvedValue({ id: "cat9" } as never);
    await createCategory(owner, { name: "  Software  " });
    expect(expenseRepo.createCategory).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Software" }),
    );
  });

  it("i fornitori sono i nomi distinti già usati (autocomplete)", async () => {
    vi.mocked(expenseRepo.listSupplierNames).mockResolvedValue(["Aruba", "OVH"]);
    await expect(listSuppliers(owner)).resolves.toEqual(["Aruba", "OVH"]);
  });
});

describe("listExpenses / getExpense", () => {
  it("member non può listare né leggere", async () => {
    await expect(listExpenses(member, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getExpense(member, "e1")).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(expenseRepo.list).not.toHaveBeenCalled();
  });

  it("query assente usa i default di paginazione", async () => {
    vi.mocked(expenseRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listExpenses(owner, undefined);
    expect(expenseRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it("spesa inesistente → NotFound", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(null);
    await expect(getExpense(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("owner ottiene la spesa", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(expense());
    await expect(getExpense(owner, "e1")).resolves.toMatchObject({ id: "e1" });
  });
});

describe("markGeneratedExpensePaid", () => {
  const scadenza = new Date("2026-01-01T00:00:00.000Z");

  it("movimento in uscita datato alla scadenza, audit expense.paid e stato paid", async () => {
    const bozza = expense({ paidFromAccountId: "a1", expenseDate: scadenza });
    vi.mocked(expenseRepo.update).mockResolvedValue(
      expense({ status: ExpenseStatus.paid }),
    );

    await markGeneratedExpensePaid(owner, bozza);

    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        fromAccountId: "a1",
        expenseId: "e1",
        movementDate: scadenza,
      }),
      expect.anything(),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "expense.paid", entityId: "e1" }),
    );
    expect(expenseRepo.update).toHaveBeenCalledWith(
      "e1",
      expect.objectContaining({ status: ExpenseStatus.paid }),
    );
  });

  it("member rifiutato; senza conto → ValidationError e nessun cambio di stato", async () => {
    await expect(
      markGeneratedExpensePaid(member, expense({ paidFromAccountId: "a1" })),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      markGeneratedExpensePaid(owner, expense({ paidFromAccountId: null })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(expenseRepo.update).not.toHaveBeenCalled();
  });

  it("il pagamento manuale di una bozza resta datato a oggi (nessuna movementDate)", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(expense({ paidFromAccountId: "a1" }));
    await changeExpenseStatus(owner, "e1", { status: ExpenseStatus.paid });
    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ movementDate: undefined }),
      expect.anything(),
    );
  });
});

describe("changeExpenseStatus", () => {
  it("spesa inesistente → NotFound", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(null);
    await expect(
      changeExpenseStatus(owner, "x", { status: ExpenseStatus.paid }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(expenseRepo.update).not.toHaveBeenCalled();
  });

  it("draft → paid con conto: genera il movimento di uscita una sola volta", async () => {
    const draft = expense({ status: ExpenseStatus.draft, moneyMovementId: null });
    const pagata = expense({ status: ExpenseStatus.paid, paidFromAccountId: "a1" });
    vi.mocked(expenseRepo.findById)
      .mockResolvedValueOnce(draft)
      .mockResolvedValue(pagata);
    await changeExpenseStatus(owner, "e1", {
      status: ExpenseStatus.paid,
      paidFromAccountId: "a1",
    });
    expect(createAutoMovement).toHaveBeenCalledTimes(1);
    expect(createAutoMovement).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ fromAccountId: "a1", toAccountId: null, expenseId: "e1" }),
      expect.anything(),
    );
  });

  it("già pagata e ri-marcata paid: nessun secondo movimento (no doppio addebito)", async () => {
    const pagata = expense({ status: ExpenseStatus.paid, paidFromAccountId: "a1", moneyMovementId: "mv1" });
    vi.mocked(expenseRepo.findById).mockResolvedValue(pagata);
    await changeExpenseStatus(owner, "e1", { status: ExpenseStatus.paid });
    expect(createAutoMovement).not.toHaveBeenCalled();
  });

  it("paid senza conto (né sulla spesa né in input) → ValidationError", async () => {
    const draft = expense({ status: ExpenseStatus.draft, paidFromAccountId: null, moneyMovementId: null });
    vi.mocked(expenseRepo.findById).mockResolvedValue(draft);
    await expect(
      changeExpenseStatus(owner, "e1", { status: ExpenseStatus.paid }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("paid → draft: audit before/after tracciato e il movimento già generato NON viene toccato", async () => {
    // Stesso arrange per due proprietà distinte dello stesso passaggio di
    // stato: il movimento resta storico (si corregge con movimenti di
    // rettifica, non cancellando l'uscita registrata — regola money di
    // CLAUDE.md) e l'audit riporta la descrizione, non solo l'id.
    vi.mocked(expenseRepo.findById).mockResolvedValue(
      expense({ status: ExpenseStatus.paid, paidFromAccountId: "a1", moneyMovementId: "mv1" }),
    );
    await changeExpenseStatus(owner, "e1", { status: ExpenseStatus.draft });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "expense.updated",
        before: { description: "Hosting", status: ExpenseStatus.paid },
        after: { description: "Hosting", status: ExpenseStatus.draft },
      }),
    );
    expect(removeMovement).not.toHaveBeenCalled();
    expect(createAutoMovement).not.toHaveBeenCalled();
  });
});

describe("updateExpense — audit", () => {
  it("registra i campi modificati sopra allo stato precedente", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(
      expense({ description: "Hosting", amount: 50 }),
    );

    await updateExpense(owner, "e1", { description: "Hosting annuale", amount: 120 });

    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "expense.updated",
        before: expect.objectContaining({ description: "Hosting", amount: 50 }),
        after: expect.objectContaining({ description: "Hosting annuale", amount: 120 }),
      }),
    );
  });

  it("un campo non toccato resta uguale nei due snapshot invece di sparire", async () => {
    // Prima `after` diventava `undefined` quando l'importo non cambiava, e il
    // dettaglio mostrava l'importo come rimosso.
    vi.mocked(expenseRepo.findById).mockResolvedValue(
      expense({ description: "Hosting", amount: 50 }),
    );

    await updateExpense(owner, "e1", { description: "Hosting annuale" });

    const chiamata = vi.mocked(writeAuditLog).mock.calls.at(-1)?.[0] as {
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    };
    expect(chiamata.before.amount).toBe(50);
    expect(chiamata.after.amount).toBe(50);
    expect(chiamata.after.description).toBe("Hosting annuale");
  });
});

describe("archiveExpense", () => {
  it("spesa inesistente → NotFound, nessun soft delete", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(null);
    await expect(archiveExpense(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
    expect(expenseRepo.softDelete).not.toHaveBeenCalled();
  });

  it("owner archivia in transazione: soft delete, movimenti rimossi e audit con lo stato precedente", async () => {
    vi.mocked(expenseRepo.findById).mockResolvedValue(
      expense({ status: ExpenseStatus.paid, moneyMovementId: "mv1" }),
    );
    await archiveExpense(owner, "e1");
    expect(expenseRepo.softDelete).toHaveBeenCalledWith("e1", expect.anything());
    expect(deleteLinkedMovements).toHaveBeenCalledWith(
      owner,
      { expenseId: "e1" },
      { movementId: "mv1" },
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "expense.deleted",
        before: {
          description: "Hosting",
          supplierName: null,
          amount: 50,
          status: ExpenseStatus.paid,
          moneyMovementId: "mv1",
        },
        after: { removedMovementIds: ["mv1"] },
      }),
      expect.anything(),
    );
  });
});

describe("spesa collegata a un progetto", () => {
  it("il progetto è verificato sul cliente, e se non torna nulla viene salvato", async () => {
    vi.mocked(assertProjectOfClient).mockRejectedValueOnce(new ValidationError("x"));
    await expect(
      createExpense(owner, {
        description: "Hosting",
        amount: 10,
        clientId: "c1",
        projectId: "p1",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(assertProjectOfClient).toHaveBeenCalledWith("p1", "c1");
    expect(expenseRepo.create).not.toHaveBeenCalled();
  });
});
