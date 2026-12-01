import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import * as taskRepo from "./task.repository";

/**
 * Integration test: verifica la paginazione di listArchivedAll (archivio task
 * generale), che prima caricava tutto senza limite.
 *
 * I task di test sono privati (ownerId = actorId univoco per il test), così
 * non si mescolano con eventuali task pubblici archiviati già presenti nel
 * DB condiviso; il cleanup cancella solo le righe create da questo test.
 */

let taskIds: string[] = [];
let actorId: string;

let codeCounter = 0;
/** Codice di prova: unico nell'azienda, fuori dalle serie vere. */
const testCode = () => `ZTEST-${Date.now()}${codeCounter++}`;

beforeEach(() => {
  taskIds = [];
  actorId = `integ-test-actor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
});

afterEach(async () => {
  await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
});

async function createArchivedTask(title: string, archivedAt: Date) {
  const t = await prisma.task.create({ data: { title, code: testCode(), ownerId: actorId, archivedAt } });
  taskIds.push(t.id);
  return t;
}

async function createActiveTask(title: string) {
  const t = await prisma.task.create({ data: { title, code: testCode(), ownerId: actorId } });
  taskIds.push(t.id);
  return t;
}

describe("task.repository listArchivedAll()", () => {
  it("pagina l'archivio generale (pageSize 2 -> 2 pagine, total corretto)", async () => {
    await createArchivedTask("Task 1", new Date("2026-01-01"));
    await createArchivedTask("Task 2", new Date("2026-01-02"));
    await createArchivedTask("Task 3", new Date("2026-01-03"));

    const page1 = await taskRepo.listArchivedAll(actorId, 1, 2);
    expect(page1.total).toBe(3);
    expect(page1.items).toHaveLength(2);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(2);

    const page2 = await taskRepo.listArchivedAll(actorId, 2, 2);
    expect(page2.total).toBe(3);
    expect(page2.items).toHaveLength(1);
  });

  it("non include task non archiviati", async () => {
    await createActiveTask("Attivo");
    await createArchivedTask("Archiviato", new Date("2026-01-01"));

    const page1 = await taskRepo.listArchivedAll(actorId, 1, 20);
    expect(page1.total).toBe(1);
    expect(page1.items[0].title).toBe("Archiviato");
  });
});

/**
 * Vista mobile planner: finestra settimanale [lun 00:00 Rome, lun+7 00:00 Rome)
 * della settimana del 2026-07-20 (CEST, UTC+2). I dueDate seguono la convenzione
 * degli <input type="date">: mezzanotte UTC del giorno scelto.
 */
const WEEK_FROM = new Date("2026-07-19T22:00:00.000Z");
const WEEK_TO = new Date("2026-07-26T22:00:00.000Z");

async function createPlannerSeed(
  title: string,
  over: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  const t = await prisma.task.create({ data: { title, code: testCode(), ...over } });
  taskIds.push(t.id);
  return t;
}

describe("task.repository listPlanner()", () => {
  it("include i miei task (privati e pubblici assegnati) della settimana e i senza-data; esclude il resto", async () => {
    const inWindow = await createPlannerSeed("privato in settimana", {
      ownerId: actorId,
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    const someday = await createPlannerSeed("privato senza data", {
      ownerId: actorId,
    });
    const assigned = await createPlannerSeed("pubblico assegnato a me", {
      assignedToId: actorId,
      dueDate: new Date("2026-07-22T00:00:00.000Z"),
    });
    const done = await createPlannerSeed("mio done in settimana", {
      ownerId: actorId,
      status: "done",
      dueDate: new Date("2026-07-23T00:00:00.000Z"),
    });
    await createPlannerSeed("pubblico NON assegnato a me", {
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    await createPlannerSeed("privato di un altro", {
      ownerId: `${actorId}-altro`,
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    await createPlannerSeed("mio eliminato", {
      ownerId: actorId,
      deletedAt: new Date(),
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    await createPlannerSeed("mio archiviato", {
      ownerId: actorId,
      archivedAt: new Date(),
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    await createPlannerSeed("mio cancellato", {
      ownerId: actorId,
      status: "cancelled",
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    await createPlannerSeed("mio fuori settimana", {
      ownerId: actorId,
      dueDate: new Date("2026-07-13T00:00:00.000Z"),
    });

    const rows = await taskRepo.listPlanner(actorId, WEEK_FROM, WEEK_TO);
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(inWindow.id);
    expect(ids).toContain(someday.id);
    expect(ids).toContain(assigned.id);
    expect(ids).toContain(done.id);
    expect(ids).toHaveLength(4);
  });

  it("bordi finestra: from incluso, to escluso", async () => {
    const atFrom = await createPlannerSeed("esattamente a from", {
      ownerId: actorId,
      dueDate: WEEK_FROM,
    });
    await createPlannerSeed("esattamente a to", {
      ownerId: actorId,
      dueDate: WEEK_TO,
    });

    const rows = await taskRepo.listPlanner(actorId, WEEK_FROM, WEEK_TO);
    const dated = rows.filter((r) => r.dueDate !== null);
    expect(dated.map((r) => r.id)).toEqual([atFrom.id]);
  });

  it("ordina per plannerOrder, poi dueDate, poi createdAt", async () => {
    const second = await createPlannerSeed("plannerOrder 2", {
      ownerId: actorId,
      plannerOrder: 2,
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    const first = await createPlannerSeed("plannerOrder 1", {
      ownerId: actorId,
      plannerOrder: 1,
      dueDate: new Date("2026-07-22T00:00:00.000Z"),
    });

    const rows = await taskRepo.listPlanner(actorId, WEEK_FROM, WEEK_TO);
    expect(rows.map((r) => r.id)).toEqual([first.id, second.id]);
  });
});

describe("task.repository maxPlannerOrderForDay()", () => {
  const dayFrom = new Date("2026-07-20T22:00:00.000Z"); // 21/07 00:00 Rome
  const dayTo = new Date("2026-07-21T22:00:00.000Z");

  it("massimo del giorno; -1 se il giorno è vuoto", async () => {
    await createPlannerSeed("ordine 1", {
      ownerId: actorId,
      plannerOrder: 1,
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    await createPlannerSeed("ordine 4", {
      ownerId: actorId,
      plannerOrder: 4,
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    await createPlannerSeed("altro giorno, ordine 9", {
      ownerId: actorId,
      plannerOrder: 9,
      dueDate: new Date("2026-07-22T00:00:00.000Z"),
    });

    expect(await taskRepo.maxPlannerOrderForDay(actorId, dayFrom, dayTo)).toBe(4);
    expect(
      await taskRepo.maxPlannerOrderForDay(
        actorId,
        new Date("2026-07-23T22:00:00.000Z"),
        new Date("2026-07-24T22:00:00.000Z"),
      ),
    ).toBe(-1);
  });

  it("from/to null: massimo tra i senza-data", async () => {
    await createPlannerSeed("senza data, ordine 7", {
      ownerId: actorId,
      plannerOrder: 7,
    });
    expect(await taskRepo.maxPlannerOrderForDay(actorId, null, null)).toBe(7);
  });
});

describe("task.repository updatePlannerPositions()", () => {
  it("applica ordine e dueDate del task spostato in un'unica transazione", async () => {
    const a = await createPlannerSeed("A", {
      ownerId: actorId,
      plannerOrder: 0,
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    const b = await createPlannerSeed("B", {
      ownerId: actorId,
      plannerOrder: 1,
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    const moved = await createPlannerSeed("spostato da un altro giorno", {
      ownerId: actorId,
      plannerOrder: 5,
      dueDate: new Date("2026-07-22T00:00:00.000Z"),
    });

    await taskRepo.updatePlannerPositions(
      [b.id, moved.id, a.id],
      { id: moved.id, dueDate: new Date("2026-07-21T00:00:00.000Z") },
      actorId,
    );

    const rows = await prisma.task.findMany({
      where: { id: { in: [a.id, b.id, moved.id] } },
      select: { id: true, plannerOrder: true, dueDate: true, updatedById: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(b.id)!.plannerOrder).toBe(0);
    expect(byId.get(moved.id)!.plannerOrder).toBe(1);
    expect(byId.get(a.id)!.plannerOrder).toBe(2);
    expect(byId.get(moved.id)!.dueDate).toEqual(
      new Date("2026-07-21T00:00:00.000Z"),
    );
    expect(byId.get(moved.id)!.updatedById).toBe(actorId);
    // I task non spostati mantengono la loro dueDate.
    expect(byId.get(a.id)!.dueDate).toEqual(new Date("2026-07-21T00:00:00.000Z"));
  });

  it("dueDate null porta il task in \"Senza data\"", async () => {
    const t = await createPlannerSeed("verso senza data", {
      ownerId: actorId,
      dueDate: new Date("2026-07-21T00:00:00.000Z"),
    });
    await taskRepo.updatePlannerPositions([t.id], { id: t.id, dueDate: null }, actorId);
    const row = await prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.dueDate).toBeNull();
  });
});

describe("task.repository subtasks", () => {
  afterEach(async () => {
    await prisma.subtask.deleteMany({ where: { taskId: { in: taskIds } } });
  });

  it("create/list roundtrip: ordinati per sortOrder, soft-deleted esclusi", async () => {
    const t = await createActiveTask("Con subtask");
    const a = await taskRepo.createSubtask(
      { taskId: t.id, title: "Primo", sortOrder: 0 },
      actorId,
    );
    const b = await taskRepo.createSubtask(
      { taskId: t.id, title: "Secondo", sortOrder: 1 },
      actorId,
    );
    await taskRepo.createSubtask(
      { taskId: t.id, title: "Eliminato", sortOrder: 2 },
      actorId,
    );
    const rows = await taskRepo.listSubtasks(t.id);
    expect(rows.map((s) => s.title)).toEqual(["Primo", "Secondo", "Eliminato"]);

    await taskRepo.softDeleteSubtask(rows[2].id, actorId);
    const after = await taskRepo.listSubtasks(t.id);
    expect(after.map((s) => s.id)).toEqual([a.id, b.id]);
    expect(await taskRepo.maxSubtaskSortOrder(t.id)).toBe(1);
  });

  it("reorderSubtasks persiste l'ordine (sortOrder = indice)", async () => {
    const t = await createActiveTask("Riordino");
    const a = await taskRepo.createSubtask(
      { taskId: t.id, title: "A", sortOrder: 0 },
      actorId,
    );
    const b = await taskRepo.createSubtask(
      { taskId: t.id, title: "B", sortOrder: 1 },
      actorId,
    );
    await taskRepo.reorderSubtasks([b.id, a.id]);
    const rows = await taskRepo.listSubtasks(t.id);
    expect(rows.map((s) => s.title)).toEqual(["B", "A"]);
  });

  it("fetchBoard conta done/totali escludendo i soft-deleted", async () => {
    // Passa da listArchivedAll (stesso fetchBoard condiviso): task archiviati
    // privati dell'attore, nessuna dipendenza da workspace/colonna.
    const t = await createArchivedTask("Board con subtask", new Date("2026-01-01"));
    const s1 = await taskRepo.createSubtask(
      { taskId: t.id, title: "Fatto", sortOrder: 0 },
      actorId,
    );
    await taskRepo.updateSubtask(s1.id, { done: true }, actorId);
    await taskRepo.createSubtask(
      { taskId: t.id, title: "Da fare", sortOrder: 1 },
      actorId,
    );
    const deleted = await taskRepo.createSubtask(
      { taskId: t.id, title: "Cestinato", sortOrder: 2 },
      actorId,
    );
    await taskRepo.softDeleteSubtask(deleted.id, actorId);
    const senza = await createArchivedTask("Senza subtask", new Date("2026-01-02"));

    const page = await taskRepo.listArchivedAll(actorId, 1, 20);
    const withSub = page.items.find((r) => r.id === t.id);
    const without = page.items.find((r) => r.id === senza.id);
    expect(withSub).toMatchObject({ subtasksDone: 1, subtasksTotal: 2 });
    expect(without).toMatchObject({ subtasksDone: 0, subtasksTotal: 0 });
  });
});

describe("task.repository fetchBoard() — nomi cliente/progetto", () => {
  let clientId: string | undefined;
  let projectId: string | undefined;

  afterEach(async () => {
    if (projectId) await prisma.project.delete({ where: { id: projectId } });
    if (clientId) await prisma.client.delete({ where: { id: clientId } });
    projectId = undefined;
    clientId = undefined;
  });

  it("risolve clientName e projectName (listArchivedAll condivide fetchBoard)", async () => {
    const client = await prisma.client.create({ data: { name: "Cliente Test Board" } });
    clientId = client.id;
    const project = await prisma.project.create({
      data: { name: "Progetto Test Board", clientId: client.id },
    });
    projectId = project.id;
    const t = await prisma.task.create({
      data: {
        title: "Con cliente e progetto",
        code: testCode(),
        ownerId: actorId,
        clientId: client.id,
        projectId: project.id,
        archivedAt: new Date("2026-01-01"),
      },
    });
    taskIds.push(t.id);

    const page = await taskRepo.listArchivedAll(actorId, 1, 20);
    const found = page.items.find((r) => r.id === t.id);
    expect(found).toMatchObject({
      clientName: "Cliente Test Board",
      projectName: "Progetto Test Board",
    });
  });

  it("clientName e projectName sono null quando il task non li ha", async () => {
    const t = await createArchivedTask("Senza cliente né progetto", new Date("2026-01-02"));
    const page = await taskRepo.listArchivedAll(actorId, 1, 20);
    const found = page.items.find((r) => r.id === t.id);
    expect(found).toMatchObject({ clientName: null, projectName: null });
  });
});

describe("task.repository: task del progetto (pagina progetto)", () => {
  // projectId univoco: i conteggi non si mescolano coi dati già nel DB.
  let projectId: string;
  const subtaskIds: string[] = [];

  beforeEach(() => {
    projectId = `integ-proj-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  });

  afterEach(async () => {
    await prisma.subtask.deleteMany({ where: { id: { in: subtaskIds } } });
    subtaskIds.length = 0;
  });

  async function projectTask(data: Omit<Prisma.TaskUncheckedCreateInput, "projectId" | "code">) {
    const t = await prisma.task.create({ data: { projectId, code: testCode(), ...data } });
    taskIds.push(t.id);
    return t;
  }

  it("le statistiche contano pubblici e propri privati, non i privati altrui né gli archiviati", async () => {
    await projectTask({ title: "Pubblico", status: "todo" });
    await projectTask({ title: "Mio privato", status: "in_progress", ownerId: actorId });
    await projectTask({ title: "Privato altrui", status: "todo", ownerId: "qualcun-altro" });
    await projectTask({ title: "Archiviato", status: "done", archivedAt: new Date() });
    await projectTask({ title: "Eliminato", status: "todo", deletedAt: new Date() });

    const stats = await taskRepo.projectTaskStats(projectId, actorId, new Date());
    expect(stats.byStatus).toEqual({ todo: 1, in_progress: 1 });
  });

  it("in ritardo: solo gli aperti con scadenza prima del limite", async () => {
    const limite = new Date("2026-09-22T22:00:00Z");
    await projectTask({ title: "Scaduto", status: "todo", dueDate: new Date("2026-09-20T10:00:00Z") });
    await projectTask({ title: "Scade oggi", status: "todo", dueDate: new Date("2026-09-23T08:00:00Z") });
    await projectTask({ title: "Fatto e scaduto", status: "done", dueDate: new Date("2026-09-20T10:00:00Z") });
    await projectTask({ title: "Senza scadenza", status: "blocked" });

    expect((await taskRepo.projectTaskStats(projectId, actorId, limite)).overdue).toBe(1);
  });

  it("per workspace conta i soli task pubblici che stanno su una board", async () => {
    await projectTask({ title: "A1", workspaceId: "ws-a" });
    await projectTask({ title: "A2", workspaceId: "ws-a", status: "done" });
    await projectTask({ title: "B privato", workspaceId: "ws-b", ownerId: actorId });
    await projectTask({ title: "Fuori board" });

    const stats = await taskRepo.projectTaskStats(projectId, actorId, new Date());
    expect(stats.byWorkspace).toEqual([{ workspaceId: "ws-a", count: 2 }]);
  });

  it("gli aperti arrivano tutti, per scadenza con i senza-scadenza in fondo", async () => {
    await projectTask({ title: "Senza scadenza", status: "todo" });
    await projectTask({ title: "Tardi", status: "in_progress", dueDate: new Date("2026-10-10") });
    await projectTask({ title: "Presto", status: "blocked", dueDate: new Date("2026-10-01") });
    await projectTask({ title: "Chiuso", status: "done" });

    const open = await taskRepo.listForProject(projectId, actorId, { scope: "open", page: 1 });
    expect(open.items.map((t) => t.title)).toEqual(["Presto", "Tardi", "Senza scadenza"]);
    expect(open.total).toBe(3);
  });

  it("i conclusi (fatti e annullati) vanno a blocchi dal cambio di stato più recente", async () => {
    for (let i = 1; i <= 21; i++) {
      await projectTask({
        title: `Fatto ${i}`,
        status: i === 21 ? "cancelled" : "done",
        statusChangedAt: new Date(Date.UTC(2026, 0, i)),
      });
    }
    await projectTask({ title: "Aperto", status: "todo" });

    const p1 = await taskRepo.listForProject(projectId, actorId, { scope: "closed", page: 1 });
    const p2 = await taskRepo.listForProject(projectId, actorId, { scope: "closed", page: 2 });
    expect(p1.total).toBe(21);
    expect(p1.items).toHaveLength(taskRepo.PROJECT_CLOSED_PAGE_SIZE);
    expect(p1.items[0].title).toBe("Fatto 21");
    expect(p2.items.map((t) => t.title)).toEqual(["Fatto 1"]);
  });

  it("ogni riga porta i subtask fatti/totali (esclusi gli eliminati) e se è privata", async () => {
    const t = await projectTask({ title: "Con subtask", ownerId: actorId });
    for (const [done, deletedAt] of [[true, null], [false, null], [true, new Date()]] as const) {
      const s = await prisma.subtask.create({ data: { taskId: t.id, title: "s", done, deletedAt } });
      subtaskIds.push(s.id);
    }

    const open = await taskRepo.listForProject(projectId, actorId, { scope: "open", page: 1 });
    expect(open.items[0]).toMatchObject({ subtasksDone: 1, subtasksTotal: 2, isPrivate: true });
  });
});
