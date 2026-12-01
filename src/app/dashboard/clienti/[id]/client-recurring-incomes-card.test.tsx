// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FixedCostFrequency, Role } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import type { RecurringIncomeData } from "@/modules/recurring-incomes/recurring-income.types";

vi.mock("@/modules/recurring-incomes/recurring-income.service", () => ({
  listRecurringIncomes: vi.fn(),
}));

import { listRecurringIncomes } from "@/modules/recurring-incomes/recurring-income.service";
import { ClientRecurringIncomesCard } from "./client-recurring-incomes-card";

const actor = { id: "o1", role: Role.owner, isActive: true, name: "Owner" } as CurrentUser;
const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

function income(over: Partial<RecurringIncomeData> = {}): RecurringIncomeData {
  return {
    id: "i1",
    name: "Canone hosting",
    description: null,
    amount: 100,
    currency: "EUR",
    frequency: FixedCostFrequency.monthly,
    startDate: null,
    endDate: null,
    sourceName: null,
    projectId: null,
    clientId: "c1",
    isActive: true,
    notes: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    ...over,
  };
}

function page(items: RecurringIncomeData[]) {
  return { items, total: items.length, page: 1, pageSize: 50 };
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("ClientRecurringIncomesCard", () => {
  it("chiede al service solo gli incassi del cliente", async () => {
    vi.mocked(listRecurringIncomes).mockResolvedValue(page([]));
    render(await ClientRecurringIncomesCard({ actor, clientId: "c1" }));

    expect(listRecurringIncomes).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({ clientId: "c1" }),
    );
    expect(screen.queryByTestId("recurring-monthly-total")).toBeNull();
    expect(
      screen.getByRole("link", { name: /Tutti/ }).getAttribute("href"),
    ).toBe("/dashboard/incassi-ricorrenti?clientId=c1");
  });

  it("la stima mensile somma solo gli incassi attivi", async () => {
    vi.mocked(listRecurringIncomes).mockResolvedValue(
      page([
        income({ id: "a", name: "Canone hosting", amount: 100 }),
        income({
          id: "b",
          name: "Manutenzione annua",
          amount: 1200,
          frequency: FixedCostFrequency.annual,
        }),
        income({ id: "c", name: "Vecchio canone", amount: 999, isActive: false }),
      ]),
    );
    render(await ClientRecurringIncomesCard({ actor, clientId: "c1" }));

    expect(screen.getByText("Canone hosting")).toBeTruthy();
    expect(screen.getByText("Vecchio canone")).toBeTruthy();
    // 100 mensile + 1200/12 annuale; i 999 inattivi restano fuori.
    expect(screen.getByTestId("recurring-monthly-total").textContent).toMatch(/200,00/);
  });

  it("sparisce se il service rifiuta (permesso mancante)", async () => {
    vi.mocked(listRecurringIncomes).mockRejectedValue(new Error("forbidden"));
    const out = await ClientRecurringIncomesCard({ actor, clientId: "c1" });
    expect(out).toBeNull();
  });
});
