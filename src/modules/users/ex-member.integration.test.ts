import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import * as commentRepo from "@/modules/comments/comment.repository";
import * as communicationRepo from "@/modules/communications/communication.repository";
import * as notificationRepo from "@/modules/notifications/notification.repository";
import * as taskRepo from "@/modules/tasks/task.repository";
import * as dashboardRepo from "@/modules/dashboard/dashboard.repository";
import * as timelineRepo from "@/modules/timeline/timeline.repository";

/**
 * Un autore, un attore o un assegnatario il cui utente non si legge (uscito,
 * rimosso, fuori azienda) compare come "Ex membro", mai vuoto e mai un errore.
 * Qui l'id non corrisponde a nessun utente; con la policy di lettura su User
 * il risultato per un non membro e' lo stesso.
 */

const ghost = () => `ghost-${randomUUID()}`;

const commentIds: string[] = [];
const communicationIds: string[] = [];
const notificationIds: string[] = [];
const taskIds: string[] = [];
const eventIds: string[] = [];

afterEach(async () => {
  await prisma.comment.deleteMany({ where: { id: { in: commentIds } } });
  await prisma.communication.deleteMany({ where: { id: { in: communicationIds } } });
  await prisma.notification.deleteMany({ where: { id: { in: notificationIds } } });
  await prisma.taskTimeEntry.deleteMany({ where: { taskId: { in: taskIds } } });
  await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  await prisma.timelineEvent.deleteMany({ where: { id: { in: eventIds } } });
  for (const list of [commentIds, communicationIds, notificationIds, taskIds, eventIds]) list.length = 0;
});

describe("Ex membro al posto di un nome che non si legge", () => {
  it("commenti: autore sconosciuto", async () => {
    const entityId = randomUUID();
    const created = await commentRepo.create({ entityType: "task", entityId, authorId: ghost(), body: "ciao" });
    commentIds.push(created.id);
    const [row] = await commentRepo.listForEntity("task", entityId);
    expect(row.authorName).toBe("Ex membro");
  });

  it("commenti: senza autore resta null", async () => {
    const entityId = randomUUID();
    const created = await commentRepo.create({ entityType: "task", entityId, authorId: null, body: "ciao" });
    commentIds.push(created.id);
    const [row] = await commentRepo.listForEntity("task", entityId);
    expect(row.authorName).toBeNull();
  });

  it("comunicazioni: creatore sconosciuto", async () => {
    const leadId = randomUUID();
    const created = await communicationRepo.create({
      leadId,
      kind: "call",
      direction: "outbound",
      body: "nota",
      occurredAt: new Date(),
      createdById: ghost(),
    });
    communicationIds.push(created.id);
    expect(created.createdByName).toBe("Ex membro");
    const rows = await communicationRepo.listForLead(leadId);
    expect(rows.map((r) => r.createdByName)).toEqual(["Ex membro"]);
  });

  it("notifiche: attore sconosciuto", async () => {
    const recipient = ghost();
    const n = await prisma.notification.create({
      data: {
        userId: recipient,
        type: "mention",
        actorId: ghost(),
        title: "t",
        url: "/dashboard",
        entityType: "task",
        entityId: randomUUID(),
      },
    });
    notificationIds.push(n.id);
    const res = await notificationRepo.listForUser(recipient, { page: 1, pageSize: 10 });
    expect(res.items.map((i) => i.actorName)).toEqual(["Ex membro"]);
  });

  it("task: assegnatario e ore registrate da un utente sconosciuto", async () => {
    const workspaceId = `ws-${randomUUID()}`;
    const task = await prisma.task.create({
      data: {
        title: "Task orfano",
        code: `ZEX-${Date.now()}`,
        workspaceId,
        assignedToId: ghost(),
        archivedAt: new Date(),
      },
    });
    taskIds.push(task.id);
    const archived = await taskRepo.listArchived(workspaceId);
    expect(archived.map((t) => t.assigneeName)).toEqual(["Ex membro"]);

    await taskRepo.createTimeEntry({ taskId: task.id, userId: ghost(), minutes: 30, note: null, workedAt: new Date() });
    const entries = await taskRepo.listTimeEntries(task.id);
    expect(entries.map((e) => e.userName)).toEqual(["Ex membro"]);
  });

  it("dashboard: carico degli altri con assegnatario non membro", async () => {
    const other = ghost();
    const task = await prisma.task.create({
      data: { title: "Carico orfano", code: `ZEX-${Date.now()}-d`, assignedToId: other },
    });
    taskIds.push(task.id);
    const rows = await dashboardRepo.othersWorkload(ghost(), new Date());
    expect(rows.find((r) => r.userId === other)?.name).toBe("Ex membro");
  });

  it("timeline: creatore non membro", async () => {
    const entityId = randomUUID();
    const e = await prisma.timelineEvent.create({
      data: { entityType: "Invoice", entityId, type: "t", title: "x", occurredAt: new Date(), createdById: ghost() },
    });
    eventIds.push(e.id);
    const [row] = await timelineRepo.listForEntities([{ entityType: "Invoice", entityId }]);
    expect(row.createdByName).toBe("Ex membro");
  });
});
