import { describe, it, expect, vi, beforeEach } from "vitest";
import { FixedCostFrequency, Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import {
  annualAmount,
  isActiveInMonth,
  monthlyAmount,
  nextOccurrence,
  occurrencesInRange,
} from "./fixed-cost.calc";

vi.mock("./fixed-cost.repository");
vi.mock("@/modules/expenses/expense.repository");
vi.mock("@/modules/expenses/expense.service", () => ({
  markGeneratedExpensePaid: vi.fn(),
}));
vi.mock("@/modules/money/money.service", () => ({
  assertCompanyAccount: vi.fn(),
  isCompanyAccount: vi.fn(),
}));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));

import * as fixedCostRepo from "./fixed-cost.repository";
import * as expenseRepo from "@/modules/expenses/expense.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { markGeneratedExpensePaid } from "@/modules/expenses/expense.service";
import {
  assertCompanyAccount,
  isCompanyAccount,
} from "@/modules/money/money.service";
import {
  archiveFixedCost,
  createFixedCost,
  getFixedCost,
  listFixedCosts,
  getFixedCostsByCategoryMonthly,
  getFixedCostsMonthlyTotal,
  materializeDueFixedCostExpenses,
  updateFixedCost,
} from "./fixed-cost.service";
import type { FixedCostData } from "./fixed-cost.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function cost(over: Partial<FixedCostData> = {}): FixedCostData {
  return {
    id: "f1",
    name: "Hosting",
    description: null,
    amount: 120,
    currency: "EUR",
    frequency: FixedCostFrequency.annual,
    startDate: null,
    endDate: null,
    categoryId: null,
    supplierName: null,
    projectId: null,
    clientId: null,
    isActive: true,
    autoCreateExpense: false,
    paidFromAccountId: null,
    lastGeneratedExpenseDate: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("normalizzazione importi", () => {
  it("monthlyAmount divide per i mesi del periodo, annualAmount riporta su base annua", () => {
    expect(monthlyAmount(120, "annual")).toBe(10);
    expect(monthlyAmount(30, "quarterly")).toBe(10);
    expect(monthlyAmount(60, "semiannual")).toBe(10);
    expect(monthlyAmount(10, "monthly")).toBe(10);
    expect(annualAmount(10, "monthly")).toBe(120);
    expect(annualAmount(120, "annual")).toBe(120);
  });
});

describe("occurrencesInRange", () => {
  it("espande una ricorrenza annuale su una sola occorrenza nell'orizzonte", () => {
    const occ = occurrencesInRange(
      { startDate: new Date("2026-01-15T00:00:00.000Z"), endDate: null, frequency: FixedCostFrequency.annual },
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2027-01-01T00:00:00.000Z"),
    );
    expect(occ).toEqual([new Date("2026-01-15T00:00:00.000Z")]);
  });

  it("espande una ricorrenza trimestrale su tutte le occorrenze nell'orizzonte", () => {
    const occ = occurrencesInRange(
      { startDate: new Date("2026-01-01T00:00:00.000Z"), endDate: null, frequency: FixedCostFrequency.quarterly },
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2026-10-01T00:00:00.000Z"),
    );
    expect(occ).toEqual([
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2026-04-01T00:00:00.000Z"),
      new Date("2026-07-01T00:00:00.000Z"),
    ]);
  });

  it("salta le occorrenze già passate rispetto a rangeStart preservando la fase", () => {
    const occ = occurrencesInRange(
      { startDate: new Date("2024-01-01T00:00:00.000Z"), endDate: null, frequency: FixedCostFrequency.quarterly },
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2026-05-01T00:00:00.000Z"),
    );
    expect(occ).toEqual([new Date("2026-01-01T00:00:00.000Z"), new Date("2026-04-01T00:00:00.000Z")]);
  });

  it("si ferma a endDate", () => {
    const occ = occurrencesInRange(
      {
        startDate: new Date("2026-01-01T00:00:00.000Z"),
        endDate: new Date("2026-03-01T00:00:00.000Z"),
        frequency: FixedCostFrequency.monthly,
      },
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2026-06-01T00:00:00.000Z"),
    );
    expect(occ).toEqual([
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2026-02-01T00:00:00.000Z"),
      new Date("2026-03-01T00:00:00.000Z"),
    ]);
  });

  it("senza startDate ancora sulla data di inizio orizzonte", () => {
    const occ = occurrencesInRange(
      { startDate: null, endDate: null, frequency: FixedCostFrequency.monthly },
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2026-03-01T00:00:00.000Z"),
    );
    expect(occ).toEqual([
      new Date("2026-01-01T00:00:00.000Z"),
      new Date("2026-02-01T00:00:00.000Z"),
    ]);
  });
});

describe("createFixedCost", () => {
  it("member non può creare", async () => {
    await expect(
      createFixedCost(member, { name: "X", amount: 10, frequency: "monthly" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("amount <= 0 rifiutato", async () => {
    await expect(
      createFixedCost(owner, { name: "X", amount: 0, frequency: "monthly" }),
    ).rejects.toThrow();
  });

  it("endDate prima di startDate rifiutata", async () => {
    await expect(
      createFixedCost(owner, {
        name: "X",
        amount: 10,
        frequency: "monthly",
        startDate: "2026-06-01",
        endDate: "2026-05-01",
      }),
    ).rejects.toThrow();
  });

  it("autoCreateExpense senza conto rifiutato dallo schema", async () => {
    await expect(
      createFixedCost(owner, {
        name: "X",
        amount: 10,
        frequency: "monthly",
        startDate: "2026-01-01",
        autoCreateExpense: true,
      }),
    ).rejects.toThrow("Conto di pagamento richiesto");
    expect(fixedCostRepo.create).not.toHaveBeenCalled();
  });

  it("verifica che il conto sia aziendale prima di salvarlo", async () => {
    vi.mocked(assertCompanyAccount).mockRejectedValueOnce(new NotFoundError("Conto non trovato"));
    await expect(
      createFixedCost(owner, {
        name: "X",
        amount: 10,
        frequency: "monthly",
        startDate: "2026-01-01",
        autoCreateExpense: true,
        paidFromAccountId: "personale",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fixedCostRepo.create).not.toHaveBeenCalled();
  });

  it("owner crea con audit", async () => {
    vi.mocked(fixedCostRepo.create).mockResolvedValue(cost());
    const c = await createFixedCost(owner, {
      name: "Hosting",
      amount: 120,
      frequency: "annual",
    });
    expect(c.id).toBe("f1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fixed_cost.created" }),
    );
  });
});

describe("materializeDueFixedCostExpenses", () => {
  it("member non autorizzato", async () => {
    await expect(materializeDueFixedCostExpenses(member)).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("crea spese draft per le ricorrenze scadute non ancora presenti", async () => {
    vi.mocked(fixedCostRepo.listAutoCreateCandidates).mockResolvedValue([
      cost({
        autoCreateExpense: true,
        startDate: new Date("2026-01-01T00:00:00.000Z"),
        frequency: FixedCostFrequency.quarterly,
      }),
    ]);
    vi.mocked(expenseRepo.findGeneratedDates).mockResolvedValue([
      new Date("2026-01-01T00:00:00.000Z"),
    ]);
    vi.mocked(expenseRepo.create).mockResolvedValue({
      id: "e1",
      description: "Hosting",
      categoryId: null,
      amount: 120,
      currency: "EUR",
      status: "draft",
      expenseDate: new Date("2026-04-01T00:00:00.000Z"),
      paidFromAccountId: null,
      projectId: null,
      clientId: null,
      supplierName: null,
      incurredByUserId: "o1",
      notes: null,
      moneyMovementId: null,
      fixedCostId: "f1",
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });

    const generated = await materializeDueFixedCostExpenses(
      owner,
      new Date("2026-04-15T00:00:00.000Z"),
    );

    expect(generated).toBe(1);
    expect(expenseRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        fixedCostId: "f1",
        status: "draft",
        expenseDate: new Date("2026-04-01T00:00:00.000Z"),
      }),
    );
    expect(fixedCostRepo.setLastGeneratedExpenseDate).toHaveBeenCalledWith(
      "f1",
      new Date("2026-04-01T00:00:00.000Z"),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fixed_cost.expense_generated" }),
    );
  });
});

describe("materializeDueFixedCostExpenses con conto di pagamento", () => {
  const dovuto = cost({
    autoCreateExpense: true,
    startDate: new Date("2026-01-01T00:00:00.000Z"),
    frequency: FixedCostFrequency.annual,
  });
  const expenseRow = (over: Record<string, unknown> = {}) =>
    ({
      id: "e1",
      description: "Hosting",
      amount: 120,
      currency: "EUR",
      status: "draft",
      expenseDate: new Date("2026-01-01T00:00:00.000Z"),
      moneyMovementId: null,
      fixedCostId: "f1",
      ...over,
    }) as never;

  it("con il conto la spesa generata viene saldata (movimento + audit nel percorso paid)", async () => {
    vi.mocked(fixedCostRepo.listAutoCreateCandidates).mockResolvedValue([
      { ...dovuto, paidFromAccountId: "acc1" },
    ]);
    vi.mocked(isCompanyAccount).mockResolvedValue(true);
    vi.mocked(expenseRepo.findGeneratedDates).mockResolvedValue([]);
    const created = expenseRow({ paidFromAccountId: "acc1" });
    vi.mocked(expenseRepo.create).mockResolvedValue(created);

    await materializeDueFixedCostExpenses(owner, new Date("2026-02-01T00:00:00.000Z"));

    expect(expenseRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ paidFromAccountId: "acc1", fixedCostId: "f1" }),
    );
    expect(markGeneratedExpensePaid).toHaveBeenCalledWith(owner, created);
  });

  it("senza conto la spesa resta bozza", async () => {
    vi.mocked(fixedCostRepo.listAutoCreateCandidates).mockResolvedValue([dovuto]);
    vi.mocked(expenseRepo.findGeneratedDates).mockResolvedValue([]);
    vi.mocked(expenseRepo.create).mockResolvedValue(expenseRow());

    await materializeDueFixedCostExpenses(owner, new Date("2026-02-01T00:00:00.000Z"));

    expect(expenseRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ status: "draft", paidFromAccountId: null }),
    );
    expect(markGeneratedExpensePaid).not.toHaveBeenCalled();
  });

  it("conto non più aziendale: bozza senza conto, la generazione non fallisce", async () => {
    vi.mocked(fixedCostRepo.listAutoCreateCandidates).mockResolvedValue([
      { ...dovuto, paidFromAccountId: "archiviato" },
    ]);
    vi.mocked(isCompanyAccount).mockResolvedValue(false);
    vi.mocked(expenseRepo.findGeneratedDates).mockResolvedValue([]);
    vi.mocked(expenseRepo.create).mockResolvedValue(expenseRow());

    await expect(
      materializeDueFixedCostExpenses(owner, new Date("2026-02-01T00:00:00.000Z")),
    ).resolves.toBe(1);

    expect(expenseRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ paidFromAccountId: null }),
    );
    expect(markGeneratedExpensePaid).not.toHaveBeenCalled();
  });
});

describe("updateFixedCost", () => {
  it("permette di svuotare campi nullable", async () => {
    vi.mocked(fixedCostRepo.findById).mockResolvedValue(
      cost({
        description: "Vecchia",
        supplierName: "OVH",
        startDate: new Date("2026-01-01T00:00:00.000Z"),
        endDate: new Date("2026-12-31T00:00:00.000Z"),
        notes: "Note",
      }),
    );
    vi.mocked(fixedCostRepo.update).mockResolvedValue(
      cost({
        description: null,
        supplierName: null,
        startDate: null,
        endDate: null,
        notes: null,
      }),
    );

    await updateFixedCost(owner, "f1", {
      description: "",
      supplierName: "",
      startDate: "",
      endDate: "",
      notes: "",
    });

    expect(fixedCostRepo.update).toHaveBeenCalledWith(
      "f1",
      expect.objectContaining({
        description: null,
        supplierName: null,
        startDate: null,
        endDate: null,
        notes: null,
      }),
    );
  });

  it("non permette autoCreateExpense attivo senza startDate effettiva", async () => {
    vi.mocked(fixedCostRepo.findById).mockResolvedValue(
      cost({
        autoCreateExpense: true,
        startDate: new Date("2026-01-01T00:00:00.000Z"),
      }),
    );

    await expect(
      updateFixedCost(owner, "f1", { startDate: "" }),
    ).rejects.toThrow("Data di inizio richiesta");

    expect(fixedCostRepo.update).not.toHaveBeenCalled();
  });
});

describe("updateFixedCost: conto di pagamento", () => {
  const auto = () =>
    cost({
      autoCreateExpense: true,
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      paidFromAccountId: "acc1",
    });

  it("non permette autoCreateExpense attivo senza conto effettivo", async () => {
    vi.mocked(fixedCostRepo.findById).mockResolvedValue(auto());
    await expect(
      updateFixedCost(owner, "f1", { paidFromAccountId: "" }),
    ).rejects.toThrow("Conto di pagamento richiesto");

    vi.mocked(fixedCostRepo.findById).mockResolvedValue(
      cost({ startDate: new Date("2026-01-01T00:00:00.000Z") }),
    );
    await expect(
      updateFixedCost(owner, "f1", { autoCreateExpense: true }),
    ).rejects.toThrow("Conto di pagamento richiesto");

    expect(fixedCostRepo.update).not.toHaveBeenCalled();
  });

  it("verifica il nuovo conto e lo salva; senza il campo lascia quello esistente", async () => {
    vi.mocked(fixedCostRepo.findById).mockResolvedValue(auto());
    vi.mocked(fixedCostRepo.update).mockResolvedValue(auto());

    await updateFixedCost(owner, "f1", { paidFromAccountId: "acc2" });
    expect(assertCompanyAccount).toHaveBeenCalledWith("acc2");
    expect(fixedCostRepo.update).toHaveBeenLastCalledWith(
      "f1",
      expect.objectContaining({ paidFromAccountId: "acc2" }),
    );

    vi.mocked(assertCompanyAccount).mockClear();
    await updateFixedCost(owner, "f1", { name: "Nuovo" });
    expect(assertCompanyAccount).not.toHaveBeenCalled();
  });
});

describe("getFixedCostsMonthlyTotal", () => {
  it("somma la stima mensile di tutti i costi attivi", async () => {
    vi.mocked(fixedCostRepo.listActive).mockResolvedValue([
      cost({ amount: 120, frequency: FixedCostFrequency.annual }),
      cost({ id: "f2", amount: 10, frequency: FixedCostFrequency.monthly }),
    ]);
    await expect(getFixedCostsMonthlyTotal(owner)).resolves.toBe(20);
  });

  it("member non autorizzato", async () => {
    await expect(getFixedCostsMonthlyTotal(member)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("getFixedCostsByCategoryMonthly", () => {
  it("raggruppa la stima mensile per categoria, senza categoria = null", async () => {
    vi.mocked(fixedCostRepo.listActive).mockResolvedValue([
      cost({ categoryId: "cat1", amount: 120, frequency: FixedCostFrequency.annual }),
      cost({
        id: "f2",
        categoryId: "cat1",
        amount: 30,
        frequency: FixedCostFrequency.quarterly,
      }),
      cost({ id: "f3", categoryId: null, amount: 10, frequency: FixedCostFrequency.monthly }),
    ]);
    const result = await getFixedCostsByCategoryMonthly(owner);
    expect(result).toEqual(
      expect.arrayContaining([
        { categoryId: "cat1", amount: 20 },
        { categoryId: null, amount: 10 },
      ]),
    );
  });

  it("member non autorizzato", async () => {
    await expect(getFixedCostsByCategoryMonthly(member)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("isActiveInMonth", () => {
  const inizio = new Date("2026-03-01T00:00:00Z");
  const fine = new Date("2026-03-31T23:59:59Z");

  it("copre i casi limite: nessuna data, non ancora iniziato, già concluso, confini inclusi", () => {
    expect(isActiveInMonth({ startDate: null, endDate: null }, fine, inizio)).toBe(true);
    expect(isActiveInMonth({ startDate: new Date("2026-04-01T00:00:00Z"), endDate: null }, fine, inizio)).toBe(false);
    expect(isActiveInMonth({ startDate: null, endDate: new Date("2026-02-01T00:00:00Z") }, fine, inizio)).toBe(false);
    expect(isActiveInMonth({ startDate: fine, endDate: null }, fine, inizio)).toBe(true);
    expect(isActiveInMonth({ startDate: null, endDate: inizio }, fine, inizio)).toBe(true);
  });
});

describe("nextOccurrence", () => {
  const mensile = FixedCostFrequency.monthly;

  it("copre i casi limite: nessun inizio, inizio futuro, avanzamento, oggi incluso, oltre endDate, periodicità annuale", () => {
    expect(nextOccurrence({ startDate: null, endDate: null, frequency: mensile })).toBeNull();

    const start = new Date("2026-06-10T00:00:00Z");
    expect(
      nextOccurrence({ startDate: start, endDate: null, frequency: mensile }, new Date("2026-01-01T00:00:00Z")),
    ).toEqual(start);

    const avanzamento = nextOccurrence(
      { startDate: new Date("2026-01-10T00:00:00Z"), endDate: null, frequency: mensile },
      new Date("2026-03-15T00:00:00Z"),
    );
    expect(avanzamento?.toISOString().slice(0, 10)).toBe("2026-04-10");

    const inizioOggi = new Date("2026-01-10T00:00:00Z");
    const oggi = nextOccurrence(
      { startDate: inizioOggi, endDate: null, frequency: mensile },
      new Date("2026-01-10T18:00:00Z"),
    );
    expect(oggi?.toISOString().slice(0, 10)).toBe("2026-01-10");

    expect(
      nextOccurrence(
        {
          startDate: new Date("2026-01-10T00:00:00Z"),
          endDate: new Date("2026-02-01T00:00:00Z"),
          frequency: mensile,
        },
        new Date("2026-03-15T00:00:00Z"),
      ),
    ).toBeNull();

    const annuale = nextOccurrence(
      { startDate: new Date("2026-01-10T00:00:00Z"), endDate: null, frequency: FixedCostFrequency.annual },
      new Date("2026-03-15T00:00:00Z"),
    );
    expect(annuale?.toISOString().slice(0, 10)).toBe("2027-01-10");
  });
});

describe("listFixedCosts / getFixedCost / archiveFixedCost", () => {
  it("member non autorizzato su nessuna delle tre", async () => {
    await expect(listFixedCosts(member, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getFixedCost(member, "f1")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(archiveFixedCost(member, "f1")).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("query assente usa i default di paginazione", async () => {
    vi.mocked(fixedCostRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listFixedCosts(owner, undefined);
    expect(fixedCostRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it("costo inesistente → NotFound (lettura e archiviazione)", async () => {
    vi.mocked(fixedCostRepo.findById).mockResolvedValue(null);
    await expect(getFixedCost(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
    await expect(archiveFixedCost(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
    expect(fixedCostRepo.softDelete).not.toHaveBeenCalled();
  });

  it("owner archivia con soft delete e audit", async () => {
    vi.mocked(fixedCostRepo.findById).mockResolvedValue(cost({ name: "Hosting" }));
    await archiveFixedCost(owner, "f1");
    expect(fixedCostRepo.softDelete).toHaveBeenCalledWith("f1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fixed_cost.deleted", entityId: "f1" }),
    );
  });
});
