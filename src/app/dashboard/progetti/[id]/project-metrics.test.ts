import { describe, expect, it } from "vitest";
import {
  groupProjectTasks,
  hoursToBill,
  hoursUsage,
  invoiceTotals,
  openTaskCount,
  projectDeadline,
  taskProgress,
} from "./project-metrics";

describe("taskProgress", () => {
  // Gli annullati non sono lavoro da fare: non contano nel totale.
  it.each([
    { byStatus: { done: 3, todo: 1 }, atteso: { done: 3, total: 4, percent: 75 } },
    { byStatus: { done: 1, todo: 1, cancelled: 5 }, atteso: { done: 1, total: 2, percent: 50 } },
    { byStatus: { done: 1, todo: 2 }, atteso: { done: 1, total: 3, percent: 33 } },
    { byStatus: { cancelled: 2 }, atteso: { done: 0, total: 0, percent: null } },
    { byStatus: {}, atteso: { done: 0, total: 0, percent: null } },
  ])("$byStatus → $atteso", ({ byStatus, atteso }) => {
    expect(taskProgress(byStatus)).toEqual(atteso);
  });
});

describe("openTaskCount", () => {
  it("conta tutto tranne fatti, annullati e cestino", () => {
    expect(
      openTaskCount({ todo: 2, in_progress: 1, blocked: 1, review: 1, done: 9, cancelled: 3 }),
    ).toBe(5);
  });
});

describe("hoursUsage", () => {
  it.each([
    { actual: 34, estimated: 40, atteso: { percent: 85, overBy: 0 } },
    { actual: 46, estimated: 40, atteso: { percent: 115, overBy: 6 } },
    { actual: 12, estimated: null, atteso: { percent: null, overBy: 0 } },
    { actual: 3, estimated: 0, atteso: { percent: null, overBy: 0 } },
  ])("$actual su $estimated → $atteso", ({ actual, estimated, atteso }) => {
    expect(hoursUsage(actual, estimated)).toEqual(atteso);
  });
});

describe("projectDeadline", () => {
  // 23 settembre, 12:00 a Roma.
  const now = new Date("2026-09-23T10:00:00Z");

  it.each([
    { caso: "senza data di fine", endDate: null, status: "active", atteso: { kind: "none" } },
    {
      caso: "progetto concluso: nessun avviso",
      endDate: "2026-09-01T00:00:00Z",
      status: "completed",
      atteso: { kind: "closed" },
    },
    {
      caso: "fine passata",
      endDate: "2026-09-20T10:00:00Z",
      status: "active",
      atteso: { kind: "overdue", days: 3 },
    },
    {
      caso: "fine oggi",
      endDate: "2026-09-23T20:00:00Z",
      status: "paused",
      atteso: { kind: "today" },
    },
    {
      // 22:30 UTC del 23 è già il 24 a Roma.
      caso: "domani in fuso Roma",
      endDate: "2026-09-23T22:30:00Z",
      status: "active",
      atteso: { kind: "upcoming", days: 1, soon: true },
    },
    {
      caso: "entro una settimana",
      endDate: "2026-09-30T10:00:00Z",
      status: "draft",
      atteso: { kind: "upcoming", days: 7, soon: true },
    },
    {
      caso: "oltre una settimana",
      endDate: "2026-10-01T10:00:00Z",
      status: "active",
      atteso: { kind: "upcoming", days: 8, soon: false },
    },
  ])("$caso", ({ endDate, status, atteso }) => {
    expect(projectDeadline(endDate, status, now)).toEqual(atteso);
  });
});

describe("groupProjectTasks", () => {
  const now = new Date("2026-09-23T10:00:00Z");
  const ctx = { actorId: "me", now };
  type T = {
    id: string;
    status: string;
    priority: string;
    dueDate: string | null;
    assignedToId: string | null;
  };
  const t = (id: string, over: Partial<T> = {}): T => ({
    id,
    status: "todo",
    priority: "medium",
    dueDate: null,
    assignedToId: null,
    ...over,
  });
  const ids = (groups: { status: string; tasks: T[] }[]) =>
    Object.fromEntries(groups.map((g) => [g.status, g.tasks.map((x) => x.id)]));

  // Ordine operativo fissato a mano: prima ciò che è in lavorazione, i conclusi
  // in fondo; gli annullati solo con «Tutti».
  it.each([
    { filter: "aperti", atteso: ["in_progress", "review", "blocked", "todo", "done"] },
    { filter: "miei", atteso: ["in_progress", "review", "blocked", "todo"] },
    { filter: "scaduti", atteso: ["in_progress", "review", "blocked", "todo"] },
    { filter: "tutti", atteso: ["in_progress", "review", "blocked", "todo", "done", "cancelled"] },
  ] as const)("i gruppi di «$filter»", ({ filter, atteso }) => {
    expect(groupProjectTasks([], filter, ctx).map((g) => g.status)).toEqual(atteso);
  });

  it("negli aperti: prima gli scaduti, poi per scadenza (senza in fondo), poi per priorità", () => {
    const groups = groupProjectTasks(
      [
        t("senza-urgente", { priority: "urgent" }),
        t("tardi", { dueDate: "2026-10-10T10:00:00Z" }),
        t("scaduto", { dueDate: "2026-09-20T10:00:00Z" }),
        t("presto-bassa", { dueDate: "2026-09-25T10:00:00Z", priority: "low" }),
        t("presto-alta", { dueDate: "2026-09-25T10:00:00Z", priority: "high" }),
        t("senza-bassa", { priority: "low" }),
      ],
      "aperti",
      ctx,
    );
    expect(ids(groups).todo).toEqual([
      "scaduto",
      "presto-alta",
      "presto-bassa",
      "tardi",
      "senza-urgente",
      "senza-bassa",
    ]);
  });

  it("i conclusi restano nell'ordine ricevuto (il più recente per primo)", () => {
    const groups = groupProjectTasks(
      [t("b", { status: "done", dueDate: "2026-01-01T00:00:00Z" }), t("a", { status: "done" })],
      "aperti",
      ctx,
    );
    expect(ids(groups).done).toEqual(["b", "a"]);
  });

  it("«Miei»: solo i task aperti assegnati a me", () => {
    const groups = groupProjectTasks(
      [
        t("mio", { assignedToId: "me" }),
        t("altrui", { assignedToId: "other" }),
        t("mio-fatto", { assignedToId: "me", status: "done" }),
      ],
      "miei",
      ctx,
    );
    expect(groups.flatMap((g) => g.tasks.map((x) => x.id))).toEqual(["mio"]);
  });

  it("«Scaduti»: solo gli aperti con scadenza passata", () => {
    const groups = groupProjectTasks(
      [
        t("scaduto", { dueDate: "2026-09-20T10:00:00Z", status: "blocked" }),
        t("oggi", { dueDate: "2026-09-23T15:00:00Z" }),
        t("fatto-scaduto", { dueDate: "2026-09-20T10:00:00Z", status: "done" }),
      ],
      "scaduti",
      ctx,
    );
    expect(groups.flatMap((g) => g.tasks.map((x) => x.id))).toEqual(["scaduto"]);
  });
});

describe("invoiceTotals", () => {
  // Una bozza non è ancora fatturata e un'annullata non lo è più.
  it("fatturato, incassato e da incassare delle fatture del progetto", () => {
    const inv = (status: string, totalAmount: number, paidAmount = 0) => ({
      status,
      totalAmount,
      paidAmount,
    });
    expect(
      invoiceTotals([
        inv("draft", 500),
        inv("issued", 1000),
        inv("partially_paid", 2000, 800),
        inv("overdue", 300),
        inv("paid", 1200, 1200),
        inv("cancelled", 900, 100),
      ]),
    ).toEqual({ invoiced: 4500, collected: 2000, outstanding: 2500 });
  });
});

describe("hoursToBill", () => {
  it.each([
    [10, 4, 6],
    [3, 5, 0], // fatturato più di quanto speso: mai negativo
    [2.5, 1.25, 1.25],
  ])("hoursToBill(%s, %s) = %s", (actual, billed, atteso) => {
    expect(hoursToBill(actual, billed)).toBe(atteso);
  });
});
