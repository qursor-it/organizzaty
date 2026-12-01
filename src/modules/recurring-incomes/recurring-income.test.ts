import { describe, it, expect, vi, beforeEach } from "vitest";
import { FixedCostFrequency, Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import {
  annualAmount,
  isActiveInMonth,
  monthlyAmount,
  nextOccurrence,
} from "./recurring-income.calc";

vi.mock("./recurring-income.repository");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));

import * as repo from "./recurring-income.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import {
  archiveRecurringIncome,
  createRecurringIncome,
  getRecurringIncome,
  getRecurringIncomesMonthlyTotal,
  listRecurringIncomes,
  updateRecurringIncome,
} from "./recurring-income.service";
import type { RecurringIncomeData } from "./recurring-income.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

function income(over: Partial<RecurringIncomeData> = {}): RecurringIncomeData {
  return {
    id: "i1",
    name: "Canone mensile cliente",
    description: null,
    amount: 1200,
    currency: "EUR",
    frequency: FixedCostFrequency.annual,
    startDate: null,
    endDate: null,
    sourceName: null,
    projectId: null,
    clientId: null,
    isActive: true,
    notes: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("normalizzazione importi", () => {
  it("monthlyAmount divide per i mesi del periodo, annualAmount riporta su base annua", () => {
    expect(monthlyAmount(1200, "annual")).toBe(100);
    expect(monthlyAmount(300, "quarterly")).toBe(100);
    expect(monthlyAmount(600, "semiannual")).toBe(100);
    expect(monthlyAmount(100, "monthly")).toBe(100);
    expect(annualAmount(100, "monthly")).toBe(1200);
    expect(annualAmount(1200, "annual")).toBe(1200);
  });
});

describe("nextOccurrence", () => {
  const ref = new Date("2026-06-26T10:00:00Z");

  it("copre i casi limite: nessun inizio, inizio futuro, avanzamento mensile, periodicità trimestrale, oltre endDate", () => {
    expect(
      nextOccurrence(
        { startDate: null, endDate: null, frequency: FixedCostFrequency.monthly },
        ref,
      ),
    ).toBeNull();

    const start = new Date("2026-09-01T00:00:00Z");
    const futuro = nextOccurrence(
      { startDate: start, endDate: null, frequency: FixedCostFrequency.monthly },
      ref,
    );
    expect(futuro?.toISOString()).toBe(start.toISOString());

    // inizio 15 gen 2026, mensile → prossima dopo il 26 giu 2026 = 15 lug 2026
    const mensile = nextOccurrence(
      {
        startDate: new Date("2026-01-15T00:00:00Z"),
        endDate: null,
        frequency: FixedCostFrequency.monthly,
      },
      ref,
    );
    expect(mensile?.toISOString().slice(0, 10)).toBe("2026-07-15");

    // inizio 10 gen 2026, trimestrale → 10 apr, 10 lug … prossima ≥ 26 giu = 10 lug
    const trimestrale = nextOccurrence(
      {
        startDate: new Date("2026-01-10T00:00:00Z"),
        endDate: null,
        frequency: FixedCostFrequency.quarterly,
      },
      ref,
    );
    expect(trimestrale?.toISOString().slice(0, 10)).toBe("2026-07-10");

    const oltreEndDate = nextOccurrence(
      {
        startDate: new Date("2026-01-15T00:00:00Z"),
        endDate: new Date("2026-05-01T00:00:00Z"),
        frequency: FixedCostFrequency.monthly,
      },
      ref,
    );
    expect(oltreEndDate).toBeNull();
  });
});

describe("createRecurringIncome", () => {
  it("member non può creare", async () => {
    await expect(
      createRecurringIncome(member, { name: "X", amount: 100, frequency: "monthly" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("amount <= 0 rifiutato", async () => {
    await expect(
      createRecurringIncome(owner, { name: "X", amount: 0, frequency: "monthly" }),
    ).rejects.toThrow();
  });

  it("endDate prima di startDate rifiutata", async () => {
    await expect(
      createRecurringIncome(owner, {
        name: "X",
        amount: 100,
        frequency: "monthly",
        startDate: "2026-06-01",
        endDate: "2026-05-01",
      }),
    ).rejects.toThrow();
  });

  it("owner crea con audit", async () => {
    vi.mocked(repo.create).mockResolvedValue(income());
    const i = await createRecurringIncome(owner, {
      name: "Canone mensile cliente",
      amount: 1200,
      frequency: "annual",
    });
    expect(i.id).toBe("i1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "recurring_income.created" }),
    );
  });
});

describe("getRecurringIncome", () => {
  it("member non autorizzato", async () => {
    await expect(getRecurringIncome(member, "i1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("id inesistente -> NotFoundError", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);
    await expect(getRecurringIncome(owner, "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("owner ottiene il record", async () => {
    vi.mocked(repo.findById).mockResolvedValue(income());
    await expect(getRecurringIncome(owner, "i1")).resolves.toEqual(income());
  });
});

describe("updateRecurringIncome", () => {
  it("member non autorizzato", async () => {
    await expect(
      updateRecurringIncome(member, "i1", { name: "Nuovo nome" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("id inesistente -> NotFoundError", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);
    await expect(
      updateRecurringIncome(owner, "missing", { name: "Nuovo nome" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("amount <= 0 rifiutato", async () => {
    vi.mocked(repo.findById).mockResolvedValue(income());
    await expect(
      updateRecurringIncome(owner, "i1", { amount: 0 }),
    ).rejects.toThrow();
  });

  it("owner aggiorna con audit", async () => {
    vi.mocked(repo.findById).mockResolvedValue(income());
    vi.mocked(repo.update).mockResolvedValue(income({ name: "Nuovo nome" }));
    const updated = await updateRecurringIncome(owner, "i1", { name: "Nuovo nome" });
    expect(updated.name).toBe("Nuovo nome");
    expect(repo.update).toHaveBeenCalledWith(
      "i1",
      expect.objectContaining({ name: "Nuovo nome", updatedById: owner.id }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "recurring_income.updated" }),
    );
  });

  it("isActive è modificabile (unico campo non presente in create)", async () => {
    vi.mocked(repo.findById).mockResolvedValue(income());
    vi.mocked(repo.update).mockResolvedValue(income({ isActive: false }));
    const updated = await updateRecurringIncome(owner, "i1", { isActive: false });
    expect(updated.isActive).toBe(false);
  });
});

describe("getRecurringIncomesMonthlyTotal", () => {
  it("somma la stima mensile di tutti gli incassi attivi", async () => {
    vi.mocked(repo.listActive).mockResolvedValue([
      income({ amount: 1200, frequency: FixedCostFrequency.annual }),
      income({ id: "i2", amount: 50, frequency: FixedCostFrequency.monthly }),
    ]);
    await expect(getRecurringIncomesMonthlyTotal(owner)).resolves.toBe(150);
  });

  it("member non autorizzato", async () => {
    await expect(getRecurringIncomesMonthlyTotal(member)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("isActiveInMonth", () => {
  const inizioMese = new Date("2026-03-01T00:00:00Z");
  const fineMese = new Date("2026-03-31T23:59:59Z");

  it("copre i casi limite: nessuna data, non ancora iniziato, già concluso, confini inclusi, finestra che contiene il mese", () => {
    expect(isActiveInMonth({ startDate: null, endDate: null }, fineMese, inizioMese)).toBe(true);

    expect(
      isActiveInMonth({ startDate: new Date("2026-04-01T00:00:00Z"), endDate: null }, fineMese, inizioMese),
    ).toBe(false);

    expect(
      isActiveInMonth({ startDate: null, endDate: new Date("2026-02-28T00:00:00Z") }, fineMese, inizioMese),
    ).toBe(false);

    expect(
      isActiveInMonth({ startDate: fineMese, endDate: null }, fineMese, inizioMese),
    ).toBe(true);

    expect(
      isActiveInMonth({ startDate: null, endDate: inizioMese }, fineMese, inizioMese),
    ).toBe(true);

    expect(
      isActiveInMonth(
        { startDate: new Date("2026-01-01T00:00:00Z"), endDate: new Date("2026-12-31T00:00:00Z") },
        fineMese,
        inizioMese,
      ),
    ).toBe(true);
  });
});

describe("listRecurringIncomes", () => {
  it("member non autorizzato", async () => {
    await expect(listRecurringIncomes(member, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(repo.list).not.toHaveBeenCalled();
  });

  it("query assente usa i default di paginazione", async () => {
    vi.mocked(repo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listRecurringIncomes(owner, undefined);
    expect(repo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it("i filtri sono inoltrati normalizzati al repository", async () => {
    vi.mocked(repo.list).mockResolvedValue({ items: [], total: 0, page: 2, pageSize: 50 });
    await listRecurringIncomes(owner, { page: "2", pageSize: "50", clientId: "c1" });
    expect(repo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, pageSize: 50, clientId: "c1" }),
    );
  });
});

describe("archiveRecurringIncome", () => {
  it("member non autorizzato", async () => {
    await expect(archiveRecurringIncome(member, "r1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(repo.softDelete).not.toHaveBeenCalled();
  });

  it("id inesistente → NotFound, nessuna cancellazione né audit", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);
    await expect(archiveRecurringIncome(owner, "x")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(repo.softDelete).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("owner archivia con soft delete e audit", async () => {
    vi.mocked(repo.findById).mockResolvedValue(income({ name: "Canone" }));
    await archiveRecurringIncome(owner, "r1");
    expect(repo.softDelete).toHaveBeenCalledWith("r1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "recurring_income.deleted",
        entityId: "r1",
        before: { name: "Canone" },
      }),
    );
  });
});
