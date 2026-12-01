import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError } from "@/lib/errors";
import { createAdmin, createMember } from "@/tests/factories";

vi.mock("./activity.repository");
vi.mock("@/modules/tasks/task.service", () => ({
  createTask: vi.fn(),
  getTask: vi.fn(),
  linkedTaskSummaries: vi.fn(async () => new Map()),
}));
vi.mock("@/modules/calendar/calendar.service", () => ({ listMyEvents: vi.fn(async () => []), respondToEvent: vi.fn() }));
vi.mock("@/modules/clients/client.service", () => ({ getClient: vi.fn() }));
vi.mock("@/modules/leads/lead.service", () => ({ getLead: vi.fn() }));
vi.mock("@/modules/projects/project.service", () => ({ getProject: vi.fn() }));
vi.mock("@/modules/clients/client.repository", () => ({ namesByIds: vi.fn(async () => new Map()) }));
vi.mock("@/modules/leads/lead.repository", () => ({ namesByIds: vi.fn(async () => new Map()) }));
vi.mock("@/modules/projects/project.repository", () => ({ namesByIds: vi.fn(async () => new Map()) }));
vi.mock("@/modules/notifications/notification.service", () => ({ notifyUsers: vi.fn() }));

import * as activityRepo from "./activity.repository";
import { createTask, getTask } from "@/modules/tasks/task.service";
import { listMyEvents } from "@/modules/calendar/calendar.service";
import { notifyUsers } from "@/modules/notifications/notification.service";
import type { CalendarEventWithParticipants } from "@/modules/calendar/calendar.types";
import { canAccessActivity } from "./activity.permissions";
import {
  createActivity,
  getActivityPage,
  moveActivity,
  promoteToTask,
  rescheduleOverdueToToday,
  sweepActivityReminders,
  updateActivity,
} from "./activity.service";
import type { ActivityRecord } from "./activity.types";

const me = createMember();

function record(over: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: "a1",
    ownerId: me.id,
    title: "Chiama Rossi",
    notes: null,
    dueAt: null,
    allDay: true,
    priority: "low",
    sortOrder: 0,
    completedAt: null,
    recurrence: null,
    reminderAt: null,
    reminderSentAt: null,
    taskId: null,
    clientId: null,
    leadId: null,
    projectId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

function event(over: Partial<CalendarEventWithParticipants>): CalendarEventWithParticipants {
  return {
    id: "ev1",
    title: "Call",
    description: null,
    startAt: new Date("2026-11-06T14:00:00Z"),
    endAt: new Date("2026-11-06T15:00:00Z"),
    allDay: false,
    clientId: null,
    leadId: null,
    projectId: null,
    externalGuestEmails: [],
    createdById: "x",
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    participants: [{ id: "p", userId: me.id, status: "invited" }],
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(activityRepo.create).mockImplementation(async (_o, d) => record(d));
  vi.mocked(activityRepo.update).mockImplementation(async (_o, _id, d) => record(d));
  vi.mocked(activityRepo.findOwned).mockResolvedValue(record());
  vi.mocked(activityRepo.countOpen).mockResolvedValue({ due: 0, inbox: 0 });
});

describe("canAccessActivity", () => {
  it.each([
    ["proprietario", me, true],
    ["admin dell'azienda, non proprietario", createAdmin(), false],
  ])("%s → %s", (_label, actor, expected) => {
    expect(canAccessActivity(actor, { ownerId: me.id })).toBe(expected);
  });
});

describe("createActivity", () => {
  it.each([
    // 6 novembre: ora solare, Roma = UTC+1.
    [{ dueDate: "2026-11-06", dueTime: "15:30" }, new Date("2026-11-06T14:30:00Z"), false],
    // 6 luglio: ora legale, Roma = UTC+2.
    [{ dueDate: "2026-07-06", dueTime: "15:30" }, new Date("2026-07-06T13:30:00Z"), false],
    [{ dueDate: "2026-11-06" }, new Date("2026-11-05T23:00:00Z"), true],
    [{}, null, true],
  ])("data %o → dueAt %s", async (due, dueAt, allDay) => {
    await createActivity(me, { title: "X", ...due });
    expect(activityRepo.create).toHaveBeenCalledWith(me.id, expect.objectContaining({ dueAt, allDay }));
  });

  it("rifiuta un orario senza data", async () => {
    await expect(createActivity(me, { title: "X", dueTime: "15:00" })).rejects.toThrow();
  });

  it("collega il task per codice salvandone l'id", async () => {
    vi.mocked(getTask).mockResolvedValue({ id: "t-cuid" } as never);
    await createActivity(me, { title: "X", taskRef: "HUB-12" });
    expect(getTask).toHaveBeenCalledWith(me, "HUB-12");
    expect(activityRepo.create).toHaveBeenCalledWith(me.id, expect.objectContaining({ taskId: "t-cuid" }));
  });

  it("non crea se il task non è leggibile", async () => {
    vi.mocked(getTask).mockRejectedValue(new NotFoundError("Task non trovato"));
    await expect(createActivity(me, { title: "X", taskRef: "HUB-99" })).rejects.toBeInstanceOf(NotFoundError);
    expect(activityRepo.create).not.toHaveBeenCalled();
  });
});

describe("updateActivity", () => {
  it("un'attività di altri non esiste", async () => {
    vi.mocked(activityRepo.findOwned).mockResolvedValue(null);
    await expect(updateActivity(me, "a1", { title: "Y" })).rejects.toBeInstanceOf(NotFoundError);
    expect(activityRepo.update).not.toHaveBeenCalled();
  });

  it.each([
    [true, expect.any(Date)],
    [false, null],
  ])("completed=%s → completedAt %s", async (completed, completedAt) => {
    await updateActivity(me, "a1", { completed });
    expect(activityRepo.update).toHaveBeenCalledWith(me.id, "a1", { completedAt });
  });

  it("una nuova data senza orario azzera l'orario", async () => {
    await updateActivity(me, "a1", { dueDate: "2026-11-09" });
    expect(activityRepo.update).toHaveBeenCalledWith(me.id, "a1", {
      dueAt: new Date("2026-11-08T23:00:00Z"),
      allDay: true,
    });
  });
});

describe("ricorrenze e promemoria", () => {
  const now = new Date("2026-11-06T10:00:00Z");

  it("completare un'attività ricorrente crea la successiva con lo stesso anticipo del promemoria", async () => {
    const weekly = record({
      recurrence: "week:1",
      dueAt: new Date("2026-11-06T14:00:00Z"), // ven 15:00 Roma
      allDay: false,
      reminderAt: new Date("2026-11-06T13:45:00Z"), // 15 minuti prima
      reminderSentAt: new Date("2026-11-06T13:45:00Z"),
      taskId: "t1",
    });
    vi.mocked(activityRepo.findOwned).mockResolvedValue(weekly);
    vi.mocked(activityRepo.update).mockImplementation(async (_o, _id, d) => ({ ...weekly, ...d }));

    await updateActivity(me, "a1", { completed: true }, now);

    expect(activityRepo.create).toHaveBeenCalledWith(me.id, expect.objectContaining({
      recurrence: "week:1",
      dueAt: new Date("2026-11-13T14:00:00Z"),
      allDay: false,
      reminderAt: new Date("2026-11-13T13:45:00Z"),
      reminderSentAt: null,
      taskId: "t1",
    }));
  });

  it("riaprire o ricompletare non crea altre occorrenze", async () => {
    vi.mocked(activityRepo.findOwned).mockResolvedValue(
      record({ recurrence: "day:1", dueAt: new Date("2026-11-05T23:00:00Z"), completedAt: new Date() }),
    );
    await updateActivity(me, "a1", { completed: true }, now);
    await updateActivity(me, "a1", { completed: false }, now);
    expect(activityRepo.create).not.toHaveBeenCalled();
  });

  it.each([
    ["togliere la data a una ricorrente", { recurrence: "day:1", dueAt: new Date("2026-11-05T23:00:00Z") }, { dueDate: null }],
    ["ricorrenza su un'attività senza data", {}, { recurrence: "day:1" }],
  ])("rifiuta: %s", async (_label, current, input) => {
    vi.mocked(activityRepo.findOwned).mockResolvedValue(record(current));
    await expect(updateActivity(me, "a1", input, now)).rejects.toThrow("Una ricorrenza richiede una data");
  });

  it("cambiare la data sposta il promemoria dello stesso intervallo e lo rimette in coda", async () => {
    vi.mocked(activityRepo.findOwned).mockResolvedValue(
      record({ dueAt: new Date("2026-11-05T23:00:00Z"), reminderAt: new Date("2026-11-05T08:00:00Z"), reminderSentAt: new Date() }),
    );
    await updateActivity(me, "a1", { dueDate: "2026-11-10" }, now);
    expect(activityRepo.update).toHaveBeenCalledWith(me.id, "a1", {
      dueAt: new Date("2026-11-09T23:00:00Z"),
      allDay: true,
      reminderAt: new Date("2026-11-09T08:00:00Z"),
      reminderSentAt: null,
    });
  });

  it("il promemoria arriva in ora di parete Roma", async () => {
    await createActivity(me, { title: "X", reminderAt: "2026-11-07T09:00" });
    expect(activityRepo.create).toHaveBeenCalledWith(me.id, expect.objectContaining({
      reminderAt: new Date("2026-11-07T08:00:00Z"),
      reminderSentAt: null,
    }));
  });
});

describe("promoteToTask", () => {
  it("crea un task pubblico assegnato a me con i dati dell'attività e lo collega", async () => {
    vi.mocked(activityRepo.findOwned).mockResolvedValue(
      record({ title: "Migrare il DNS", notes: "Prima il **TTL**", priority: "high", dueAt: new Date("2026-11-08T23:00:00Z"), clientId: "c1" }),
    );
    vi.mocked(createTask).mockResolvedValue({ id: "t9", code: "HUB-40" } as never);

    expect(await promoteToTask(me, "a1")).toEqual({ id: "t9", code: "HUB-40" });
    expect(createTask).toHaveBeenCalledWith(me, expect.objectContaining({
      title: "Migrare il DNS",
      description: expect.stringContaining("<strong>TTL</strong>"),
      priority: "high",
      dueDate: "2026-11-09",
      clientId: "c1",
      assignedToId: me.id,
      isPrivate: false,
    }));
    expect(activityRepo.update).toHaveBeenCalledWith(me.id, "a1", { taskId: "t9" });
  });

  it("un'attività già collegata non si promuove due volte", async () => {
    vi.mocked(activityRepo.findOwned).mockResolvedValue(record({ taskId: "t1" }));
    await expect(promoteToTask(me, "a1")).rejects.toThrow("già collegata");
    expect(createTask).not.toHaveBeenCalled();
  });
});

describe("sweepActivityReminders", () => {
  it("notifica solo il proprietario e solo i promemoria che riesce a prenotare", async () => {
    const now = new Date("2026-11-06T10:00:00Z");
    vi.mocked(activityRepo.findDueReminders).mockResolvedValue([
      record({ id: "a", title: "Chiama Rossi", ownerId: "u1", reminderAt: now }),
      record({ id: "b", title: "Già presa da un altro giro", ownerId: "u2", reminderAt: now }),
    ]);
    vi.mocked(activityRepo.claimReminders).mockResolvedValue(["a"]);

    expect(await sweepActivityReminders(now)).toBe(1);
    expect(activityRepo.claimReminders).toHaveBeenCalledWith(["a", "b"], now);
    expect(notifyUsers).toHaveBeenCalledTimes(1);
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "activity_reminder", activityId: "a", ownerUserId: "u1", url: expect.stringContaining("/dashboard/attivita?a=a") }),
    );
  });
});

describe("getActivityPage", () => {
  const now = new Date("2026-11-06T10:00:00Z");

  it("Oggi: separa le scadute e mette gli eventi del giorno", async () => {
    vi.mocked(activityRepo.listOpenDue).mockResolvedValue([
      record({ id: "late", dueAt: new Date("2026-11-03T23:00:00Z") }),
      record({ id: "today", dueAt: new Date("2026-11-06T10:00:00Z"), allDay: false }),
    ]);
    vi.mocked(listMyEvents).mockResolvedValue([event({})]);

    const page = await getActivityPage(me, "today", now);

    expect(page.overdue.map((a) => a.id)).toEqual(["late"]);
    expect(page.days).toHaveLength(1);
    expect(page.days[0]).toMatchObject({ key: "2026-11-06", activities: [{ id: "today", time: "11:00" }] });
    expect(page.days[0].events).toEqual([expect.objectContaining({ id: "ev1", myStatus: "invited" })]);
  });

  it("Prossimi 7 giorni: un evento su più giorni compare in ogni giorno coperto", async () => {
    vi.mocked(activityRepo.listOpenDue).mockResolvedValue([]);
    vi.mocked(listMyEvents).mockResolvedValue([
      // Fiera dal 9 al 10 novembre, tutto il giorno (00:00 → 23:59 Roma).
      event({ id: "fiera", allDay: true, startAt: new Date("2026-11-08T23:00:00Z"), endAt: new Date("2026-11-10T22:59:00Z") }),
    ]);

    const page = await getActivityPage(me, "upcoming", now);

    expect(page.days.map((d) => d.key)).toEqual([
      "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12",
    ]);
    expect(page.days.filter((d) => d.events.length > 0).map((d) => d.key)).toEqual(["2026-11-09", "2026-11-10"]);
  });
});

describe("moveActivity", () => {
  it.each([
    ["con orario: cambia giorno e tiene l'ora", { dueAt: new Date("2026-11-06T14:30:00Z"), allDay: false }, "2026-11-09", { dueAt: new Date("2026-11-09T14:30:00Z"), allDay: false }],
    ["senza data → giorno, tutto il giorno", { dueAt: null, allDay: true }, "2026-11-09", { dueAt: new Date("2026-11-08T23:00:00Z"), allDay: true }],
    ["verso la Posta in arrivo perde la data", { dueAt: new Date("2026-11-06T14:30:00Z"), allDay: false }, null, { dueAt: null, allDay: true }],
  ])("%s", async (_label, current, dayKey, expected) => {
    vi.mocked(activityRepo.findOwned).mockResolvedValue(record(current));
    await moveActivity(me, "a1", { dayKey, orderedIds: ["a1"] });
    expect(activityRepo.update).toHaveBeenCalledWith(me.id, "a1", expected);
    expect(activityRepo.reorder).toHaveBeenCalledWith(me.id, ["a1"]);
  });

  it("nello stesso giorno riordina soltanto", async () => {
    vi.mocked(activityRepo.findOwned).mockResolvedValue(record({ dueAt: new Date("2026-11-06T14:30:00Z"), allDay: false }));
    await moveActivity(me, "a1", { dayKey: "2026-11-06", orderedIds: ["b", "a1"] });
    expect(activityRepo.update).not.toHaveBeenCalled();
    expect(activityRepo.reorder).toHaveBeenCalledWith(me.id, ["b", "a1"]);
  });
});

describe("rescheduleOverdueToToday", () => {
  it("porta le scadute a oggi mantenendo l'orario", async () => {
    vi.mocked(activityRepo.listOpenDue).mockResolvedValue([
      record({ id: "a", dueAt: new Date("2026-11-03T23:00:00Z"), allDay: true }),
      record({ id: "b", dueAt: new Date("2026-11-04T08:15:00Z"), allDay: false }),
    ]);

    await rescheduleOverdueToToday(me, new Date("2026-11-06T10:00:00Z"));

    expect(activityRepo.updateEach).toHaveBeenCalledWith(me.id, [
      { id: "a", data: { dueAt: new Date("2026-11-05T23:00:00Z") } },
      { id: "b", data: { dueAt: new Date("2026-11-06T08:15:00Z") } },
    ]);
  });
});
