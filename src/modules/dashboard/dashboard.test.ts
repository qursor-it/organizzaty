import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./dashboard.repository");

import * as dashboardRepo from "./dashboard.repository";
import { getOverview } from "./dashboard.service";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(dashboardRepo.economics).mockResolvedValue({
    cashedIn: 1000,
    outstanding: 500,
    accountsBalance: 2000,
    totalExpenses: 400,
  });
  vi.mocked(dashboardRepo.pipeline).mockResolvedValue({
    leadsByStatus: [],
    quotesSentValue: 0,
  });
  vi.mocked(dashboardRepo.monthlyTrend).mockResolvedValue([
    { month: "2026-06", incassi: 1000, spese: 400 },
  ]);
  vi.mocked(dashboardRepo.leadFlow).mockResolvedValue({
    months: [{ month: "2026-06", count: 5 }],
    total: 5,
    converted: 2,
  });
  vi.mocked(dashboardRepo.leadFunnel).mockResolvedValue([
    { status: "new", count: 5 },
    { status: "contacted", count: 3 },
    { status: "quote_sent", count: 2 },
    { status: "won", count: 1 },
  ]);
  vi.mocked(dashboardRepo.work).mockResolvedValue({
    myOpenTasks: 3,
    activeProjects: 2,
    projectsByStatus: [
      { status: "active", count: 2 },
      { status: "paused", count: 0 },
      { status: "completed", count: 1 },
    ],
  });
  vi.mocked(dashboardRepo.counters).mockResolvedValue({
    tasksDue: 1,
    invoicesOverdue: 0,
    quotesExpiring: 0,
    paymentsExpected: 0,
  });
});

describe("getOverview", () => {
  it("owner riceve le KPI economiche", async () => {
    const o = await getOverview(owner);
    expect(o.economics?.cashedIn).toBe(1000);
    expect(o.economics?.totalExpenses).toBe(400);
    expect(o.counters?.tasksDue).toBe(1);
    expect(o.work.myOpenTasks).toBe(3);
    expect(o.trend).toEqual([{ month: "2026-06", incassi: 1000, spese: 400 }]);
  });

  it("member NON riceve KPI economiche, ma vede i propri task", async () => {
    const o = await getOverview(member);
    expect(o.economics).toBeNull();
    expect(o.pipeline).toBeNull();
    expect(o.trend).toBeNull();
    expect(o.leadFlow).toBeNull();
    expect(o.leadFunnel).toBeNull();
    expect(o.counters).toBeNull();
    expect(o.work.myOpenTasks).toBe(3);
    expect(dashboardRepo.economics).not.toHaveBeenCalled();
    expect(dashboardRepo.monthlyTrend).not.toHaveBeenCalled();
    expect(dashboardRepo.leadFlow).not.toHaveBeenCalled();
    expect(dashboardRepo.leadFunnel).not.toHaveBeenCalled();
  });

  it("ogni valore segue il modulo da cui viene", async () => {
    const o = await getOverview({
      id: "a9",
      role: Role.admin,
      isActive: true,
      moduleAccess: { invoices: "none", leads: "none", tasks: "none", projects: "none" },
    });
    expect(o.economics).toEqual({ cashedIn: 1000, outstanding: null, accountsBalance: 2000, totalExpenses: 400 });
    expect(o.counters).toEqual({ tasksDue: null, invoicesOverdue: null, quotesExpiring: 0, paymentsExpected: 0 });
    expect(o.pipeline).toEqual({ leadsByStatus: [], quotesSentValue: 0 });
    expect(o.leadFlow).toBeNull();
    expect(o.leadFunnel).toBeNull();
    expect(o.work).toEqual({ myOpenTasks: null, activeProjects: null, projectsByStatus: null });
    expect(o.staleTasks).toEqual({ mine: [], all: [] });
    expect(dashboardRepo.staleTasks).not.toHaveBeenCalled();
  });

  it("senza incassi o spese il trend non arriva", async () => {
    expect((await getOverview({ id: "a9", role: Role.admin, isActive: true, moduleAccess: { expenses: "none" } })).trend).toBeNull();
  });
});
