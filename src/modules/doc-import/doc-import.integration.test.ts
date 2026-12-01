import { afterEach, beforeAll, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import { getNote } from "@/modules/notes/note.service";
import { archiveTask, updateTask } from "@/modules/tasks/task.service";
import { createWorkspace } from "@/modules/workspaces/workspace.service";
import { importDocument } from "./doc-import.service";

/**
 * Integration test del doc-import (PostgreSQL reale): solo ciò che l'unit non
 * può provare — l'idempotenza vera, la generazione dei codici sotto il
 * contatore del workspace, e la privacy vera delle note.
 *
 * I sei casi sono quelli della § "Verifica end-to-end" dell'epic
 * (docs/epic/connettore-claude-mcp.md), portati a livello di service.
 *
 * Ogni test lavora su un workspace e un `source.ref` propri: il DB è condiviso
 * e `Task.code` è unico nell'azienda, quindi una chiave di workspace fissa
 * ("HUB") collderebbe con i dati già presenti. Il cleanup cancella solo le
 * righe create qui.
 */

// Il sidecar collab non fa parte di questo test: senza l'URL interno,
// publishBoardChange si degrada in silenzio invece di aprire una fetch per import.
beforeAll(() => {
  delete process.env.COLLAB_INTERNAL_URL;
});

let userIds: string[] = [];
let workspaceIds: string[] = [];

afterEach(async () => {
  const tasks = await prisma.task.findMany({
    where: { workspaceId: { in: workspaceIds } },
    select: { id: true },
  });
  const taskIds = tasks.map((t) => t.id);
  await prisma.subtask.deleteMany({ where: { taskId: { in: taskIds } } });
  await prisma.comment.deleteMany({ where: { entityId: { in: taskIds } } });
  await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  await prisma.note.deleteMany({ where: { authorId: { in: userIds } } });
  await prisma.kanbanColumn.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
  await prisma.kanbanWorkspace.deleteMany({ where: { id: { in: workspaceIds } } });
  await prisma.timelineEvent.deleteMany({ where: { createdById: { in: userIds } } });
  await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  userIds = [];
  workspaceIds = [];
});

function unique(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function createUser(role: Role): Promise<AuthUser> {
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest DocImport ${role}`,
      email: `zinteg-docimport-${unique()}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role } },
    },
  });
  userIds.push(user.id);
  return { id: user.id, role, isActive: true };
}

/** Workspace con chiave dedicata (max 6 caratteri, solo A-Z0-9). */
async function createBoard(actor: AuthUser) {
  const key = `Z${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const ws = await createWorkspace(actor, { name: `ZIntegTest ${key}`, key });
  workspaceIds.push(ws.id);
  return ws;
}

function documento(
  workspaceId: string,
  ref: string,
  tasks: { key: string; title: string }[],
  over: Record<string, unknown> = {},
) {
  return {
    source: { ref, title: "Piano di prova" },
    workspaceRef: workspaceId,
    mode: "apply",
    tasks,
    ...over,
  };
}

describe("doc-import — applicazione su database reale", () => {
  it("ri-applicare lo stesso documento non riscrive nulla", async () => {
    const actor = await createUser(Role.owner);
    const ws = await createBoard(actor);
    const ref = `docs/plans/idempotenza-${unique()}.md`;
    const tasks = [
      { key: "auth", title: "Rifattorizzare l'auth" },
      { key: "db", title: "Migrare il database" },
      { key: "ui", title: "Rifare la board" },
    ];

    const first = await importDocument(actor, documento(ws.id, ref, tasks));
    expect(first.summary.created).toBe(3);

    const before = await prisma.task.findMany({
      where: { workspaceId: ws.id },
      select: { id: true, updatedAt: true },
      orderBy: { id: "asc" },
    });

    const second = await importDocument(actor, documento(ws.id, ref, tasks));
    expect(second.summary).toMatchObject({ created: 0, updated: 0, unchanged: 3 });

    const after = await prisma.task.findMany({
      where: { workspaceId: ws.id },
      select: { id: true, updatedAt: true },
      orderBy: { id: "asc" },
    });
    expect(after).toEqual(before);
  });

  it("assegna i codici progressivi e avanza il contatore del workspace di N", async () => {
    const actor = await createUser(Role.owner);
    const ws = await createBoard(actor);
    const ref = `docs/plans/codici-${unique()}.md`;

    const outcome = await importDocument(
      actor,
      documento(ws.id, ref, [
        { key: "uno", title: "Uno" },
        { key: "due", title: "Due" },
        { key: "tre", title: "Tre" },
      ]),
    );

    expect(outcome.tasks.map((t) => t.code)).toEqual([`${ws.key}-1`, `${ws.key}-2`, `${ws.key}-3`]);
    const reloaded = await prisma.kanbanWorkspace.findUnique({ where: { id: ws.id } });
    expect(reloaded?.taskCount).toBe(ws.taskCount + 3);
  });

  it("lo stato deciso da un umano sopravvive al documento che cambia titolo", async () => {
    const actor = await createUser(Role.owner);
    const ws = await createBoard(actor);
    const ref = `docs/plans/stato-${unique()}.md`;

    const first = await importDocument(
      actor,
      documento(ws.id, ref, [{ key: "auth", title: "Titolo iniziale" }]),
    );
    const taskId = first.tasks[0].taskId!;
    await updateTask(actor, taskId, { status: "done" });

    const second = await importDocument(
      actor,
      documento(ws.id, ref, [{ key: "auth", title: "Titolo nuovo" }]),
    );
    expect(second.tasks[0]).toMatchObject({ action: "update", changed: ["title"] });

    const task = await prisma.task.findUnique({ where: { id: taskId } });
    expect(task?.title).toBe("Titolo nuovo");
    expect(task?.status).toBe("done");
  });

  it("un task cancellato non viene mai ricreato", async () => {
    const actor = await createUser(Role.owner);
    const ws = await createBoard(actor);
    const ref = `docs/plans/cancellato-${unique()}.md`;
    const tasks = [{ key: "auth", title: "Rifattorizzare l'auth" }];

    const first = await importDocument(actor, documento(ws.id, ref, tasks));
    await archiveTask(actor, first.tasks[0].taskId!);

    const second = await importDocument(actor, documento(ws.id, ref, tasks));
    expect(second.tasks[0]).toMatchObject({ action: "skipped", reason: "deleted" });
    expect(await prisma.task.count({ where: { workspaceId: ws.id } })).toBe(1);
  });

  it("una nota importata pubblica è visibile a un altro utente", async () => {
    const autore = await createUser(Role.owner);
    const altro = await createUser(Role.member);
    const ws = await createBoard(autore);
    const ref = `docs/plans/nota-${unique()}.md`;

    const outcome = await importDocument(
      autore,
      documento(ws.id, ref, [], {
        note: { contentMarkdown: "# Piano\n\nPrimo paragrafo.", visibility: "public" },
      }),
    );
    const noteId = outcome.note!.noteId!;

    const vista = await getNote(altro, noteId);
    expect(vista.isPublic).toBe(true);
    expect(vista.content).toContain("<h1>Piano</h1>");
  });

  it("il documento rinominato riancora i task invece di duplicarli", async () => {
    const actor = await createUser(Role.owner);
    const ws = await createBoard(actor);
    const vecchio = `docs/plans/rekey-${unique()}.md`;
    const nuovo = `docs/plans/rekey-${unique()}-rinominato.md`;
    const tasks = [
      { key: "auth", title: "Rifattorizzare l'auth" },
      { key: "db", title: "Migrare il database" },
    ];

    await importDocument(actor, documento(ws.id, vecchio, tasks));

    const outcome = await importDocument(
      actor,
      documento(ws.id, nuovo, tasks, {
        source: { ref: nuovo, title: "Piano di prova", previousRef: vecchio },
      }),
    );

    expect(outcome.summary).toMatchObject({ created: 0, rekeyed: 2 });
    const righe = await prisma.task.findMany({
      where: { workspaceId: ws.id },
      select: { externalId: true },
      orderBy: { code: "asc" },
    });
    expect(righe).toHaveLength(2);
    expect(righe.every((r) => r.externalId?.startsWith(`claude:${nuovo}#`))).toBe(true);
  });
});
