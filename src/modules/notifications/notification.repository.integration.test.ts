import { afterEach, beforeEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { NotificationInsert } from "@/lib/notifications-core";
import * as notificationRepo from "./notification.repository";

/**
 * Integration test su Postgres reale (vedi .claude/skills/verify/SKILL.md):
 * dedup round-trip via createNotificationsDeduped (che qui gira su
 * `prisma.notification` vero, non un delegate finto — vedi
 * notifications-core.test.ts per la logica pura), scoping per utente su
 * markRead, ordinamento/paginazione di listForUser.
 *
 * DB condiviso: si creano solo le righe necessarie (utenti marcati
 * "ZIntegTest") e si cancellano per id in afterEach.
 */

let userIds: string[] = [];
let notificationIds: string[] = [];

beforeEach(() => {
  userIds = [];
  notificationIds = [];
});

afterEach(async () => {
  if (notificationIds.length) {
    await prisma.notification.deleteMany({ where: { id: { in: notificationIds } } });
  }
  if (userIds.length) {
    await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  }
});

async function createUser(name: string) {
  const user = await platformDb.user.create({
    data: {
      name,
      email: `zinteg-notif-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.member } },
    },
  });
  userIds.push(user.id);
  return user;
}

function row(over: Partial<NotificationInsert> = {}): NotificationInsert {
  return {
    userId: "u1",
    type: "mention",
    actorId: null,
    title: "Titolo",
    snippet: null,
    url: "/dashboard/task/1",
    entityType: "task",
    entityId: "t1",
    ...over,
  };
}

async function trackRowsFor(userId: string) {
  const rows = await prisma.notification.findMany({ where: { userId } });
  notificationIds.push(...rows.map((r) => r.id));
  return rows;
}

describe("notification.repository.insertMany — dedup round-trip", () => {
  it("inserisce, salta il duplicato non letto, reinserisce dopo la lettura", async () => {
    const user = await createUser("ZIntegTest Notif Recipient");

    const first = await notificationRepo.insertMany([
      row({ userId: user.id, entityId: "task-A" }),
    ]);
    expect(first).toEqual([user.id]);
    await trackRowsFor(user.id);
    expect(await prisma.notification.count({ where: { userId: user.id } })).toBe(1);

    // Stessa tripla (type, entityType, entityId), notifica ancora non letta → dedup.
    const second = await notificationRepo.insertMany([
      row({ userId: user.id, entityId: "task-A" }),
    ]);
    expect(second).toEqual([]);
    expect(await prisma.notification.count({ where: { userId: user.id } })).toBe(1);

    // Una volta letta, la stessa tripla può essere reinserita.
    await prisma.notification.updateMany({
      where: { userId: user.id },
      data: { readAt: new Date() },
    });
    const third = await notificationRepo.insertMany([
      row({ userId: user.id, entityId: "task-A" }),
    ]);
    expect(third).toEqual([user.id]);
    await trackRowsFor(user.id);
    expect(await prisma.notification.count({ where: { userId: user.id } })).toBe(2);
  });
});

describe("notification.repository.countUnread", () => {
  it("conta solo le notifiche non lette dell'utente, non quelle altrui", async () => {
    const user = await createUser("ZIntegTest Notif Unread");
    const other = await createUser("ZIntegTest Notif UnreadOther");

    await notificationRepo.insertMany([
      row({ userId: user.id, entityId: "e1" }),
      row({ userId: user.id, entityId: "e2" }),
      row({ userId: other.id, entityId: "e3" }),
    ]);
    const mine = await trackRowsFor(user.id);
    await trackRowsFor(other.id);

    expect(await notificationRepo.countUnread(user.id)).toBe(2);
    expect(await notificationRepo.countUnread(other.id)).toBe(1);

    await notificationRepo.markRead(user.id, mine[0].id);
    expect(await notificationRepo.countUnread(user.id)).toBe(1);
  });
});

describe("notification.repository.markRead", () => {
  it("segna letta solo se la riga appartiene all'utente (scoping nel WHERE)", async () => {
    const owner = await createUser("ZIntegTest Notif Owner");
    const stranger = await createUser("ZIntegTest Notif Stranger");

    await notificationRepo.insertMany([row({ userId: owner.id, entityId: "e1" })]);
    const [created] = await trackRowsFor(owner.id);

    const resultForStranger = await notificationRepo.markRead(stranger.id, created.id);
    expect(resultForStranger).toBe(false);
    const stillUnread = await prisma.notification.findUnique({ where: { id: created.id } });
    expect(stillUnread?.readAt).toBeNull();

    const resultForOwner = await notificationRepo.markRead(owner.id, created.id);
    expect(resultForOwner).toBe(true);
    const nowRead = await prisma.notification.findUnique({ where: { id: created.id } });
    expect(nowRead?.readAt).not.toBeNull();

    // Già letta: un secondo markRead non trova righe da aggiornare (WHERE readAt: null).
    const resultAgain = await notificationRepo.markRead(owner.id, created.id);
    expect(resultAgain).toBe(false);
  });
});

describe("notification.repository.markAllRead", () => {
  it("segna lette tutte le notifiche non lette dell'utente, non tocca le altrui", async () => {
    const user = await createUser("ZIntegTest Notif MarkAll");
    const other = await createUser("ZIntegTest Notif MarkAllOther");

    await notificationRepo.insertMany([
      row({ userId: user.id, entityId: "e1" }),
      row({ userId: user.id, entityId: "e2" }),
      row({ userId: other.id, entityId: "e3" }),
    ]);
    await trackRowsFor(user.id);
    await trackRowsFor(other.id);

    const count = await notificationRepo.markAllRead(user.id);
    expect(count).toBe(2);
    expect(await notificationRepo.countUnread(user.id)).toBe(0);
    expect(await notificationRepo.countUnread(other.id)).toBe(1);
  });
});

describe("notification.repository.listForUser", () => {
  it("ordina per createdAt desc, pagina, filtra unreadOnly e risolve il nome dell'attore in batch", async () => {
    const user = await createUser("ZIntegTest Notif List");
    const actor = await createUser("ZIntegTest Notif Actor");

    const base = new Date("2026-01-01T10:00:00.000Z");
    const created = await Promise.all(
      ["e1", "e2", "e3"].map((entityId, i) =>
        prisma.notification.create({
          data: {
            userId: user.id,
            type: "mention",
            actorId: i === 0 ? actor.id : null,
            title: `Titolo ${entityId}`,
            url: "/dashboard/x",
            entityType: "task",
            entityId,
            createdAt: new Date(base.getTime() + i * 1000),
          },
        }),
      ),
    );
    notificationIds.push(...created.map((r) => r.id));

    const page1 = await notificationRepo.listForUser(user.id, { page: 1, pageSize: 2 });
    expect(page1.total).toBe(3);
    expect(page1.items.map((i) => i.title)).toEqual(["Titolo e3", "Titolo e2"]);

    const page2 = await notificationRepo.listForUser(user.id, { page: 2, pageSize: 2 });
    expect(page2.items.map((i) => i.title)).toEqual(["Titolo e1"]);
    expect(page2.items[0].actorId).toBe(actor.id);
    expect(page2.items[0].actorName).toBe(actor.name);

    // e2/e3 senza attore risolvono actorName a null.
    expect(page1.items.every((i) => i.actorId === null && i.actorName === null)).toBe(true);

    // La più recente (e3) segnata letta: unreadOnly la esclude, l'ordine resta desc.
    await notificationRepo.markRead(user.id, created[2].id);
    const unread = await notificationRepo.listForUser(user.id, {
      unreadOnly: true,
      page: 1,
      pageSize: 10,
    });
    expect(unread.total).toBe(2);
    expect(unread.items.map((i) => i.title)).toEqual(["Titolo e2", "Titolo e1"]);
  });
});
