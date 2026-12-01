import { prisma } from "@/lib/db";
import { listAccountsWithBalances } from "@/modules/money/money.repository";
import { listActive as listActiveRecurringIncomes } from "@/modules/recurring-incomes/recurring-income.repository";
import type { ForecastInputs } from "./forecast.types";

export async function getForecastInputs(
  opts: { excludeTaxAccounts?: boolean } = {},
): Promise<ForecastInputs> {
  const [accounts, invoices, payments, quotes, fixedCosts, recurringIncomes] =
    await Promise.all([
      listAccountsWithBalances(),
      prisma.invoice.findMany({
        where: {
          deletedAt: null,
          status: { in: ["issued", "partially_paid", "overdue"] },
        },
        select: { id: true, totalAmount: true, paidAmount: true, dueDate: true },
      }),
      prisma.payment.findMany({
        where: { deletedAt: null, status: "expected" },
        select: { amount: true, expectedDate: true, invoiceId: true },
      }),
      prisma.quote.findMany({
        where: { deletedAt: null, status: "sent" },
        select: { totalAmount: true, validUntil: true },
      }),
      prisma.fixedCost.findMany({
        where: { deletedAt: null, isActive: true },
        select: { amount: true, frequency: true, startDate: true, endDate: true },
      }),
      listActiveRecurringIncomes(),
    ]);

  const balanceAccounts = opts.excludeTaxAccounts
    ? accounts.filter((a) => a.type !== "tax_reserve")
    : accounts;

  return {
    startingBalance: balanceAccounts.reduce((s, a) => s + a.balance, 0),
    invoices: invoices.map((i) => ({
      id: i.id,
      amount: i.totalAmount.toNumber() - i.paidAmount.toNumber(),
      date: i.dueDate,
    })),
    expectedPayments: payments.map((p) => ({
      amount: p.amount.toNumber(),
      date: p.expectedDate,
      invoiceId: p.invoiceId,
    })),
    openQuotes: quotes.map((q) => ({
      amount: q.totalAmount.toNumber(),
      date: q.validUntil,
    })),
    fixedCosts: fixedCosts.map((f) => ({
      amount: f.amount.toNumber(),
      frequency: f.frequency,
      startDate: f.startDate,
      endDate: f.endDate,
    })),
    recurringIncomes: recurringIncomes.map((r) => ({
      amount: r.amount,
      frequency: r.frequency,
      startDate: r.startDate,
      endDate: r.endDate,
    })),
  };
}
