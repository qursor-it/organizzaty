import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";

/**
 * Una notifica generata in A non arriva a un utente di B (A4, task 4): né come
 * riga in-app, né come bump del topic SSE `user:<id>`, né come messaggio sul
 * Discord di B. Il webhook è quello dell'azienda dell'evento.
 */
vi.mock("@/lib/collab/publish", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/collab/publish")>()),
  publishTopic: vi.fn(async () => {}),
}));

import { publishTopic, userTopic } from "@/lib/collab/publish";
import { notifyUsers } from "./notification.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

const WEBHOOK_A = "https://discord.com/api/webhooks/1000/zinteg-a";
const WEBHOOK_B = "https://discord.com/api/webhooks/2000/zinteg-b";
const fetchMock = vi.fn(async (..._args: unknown[]) => new Response(null, { status: 204 }));

const orgIds: string[] = [];
const userIds: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await platformDb.notification.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function azienda(nome: string, webhookUrl: string) {
  const org = await createTestOrganization({ data: { name: `ZIntegTest Notifiche ${nome}` } });
  orgIds.push(org.id);
  await platformDb.organizationSettings.create({
    data: { organizationId: org.id, discordEnabled: true, discordWebhookUrl: webhookUrl, discordNotifyCalendarEvent: true },
  });
  return org.id;
}

async function membro(organizationId: string, nome: string) {
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${nome}`,
      email: `zinteg.notif.${nome.toLowerCase()}.${randomUUID()}@test.local`,
      memberships: { create: { organizationId, role: Role.member } },
    },
  });
  userIds.push(user.id);
  return user.id;
}

function evento(participantUserIds: string[], createdByUserId: string) {
  return {
    type: "calendar_event_participants" as const,
    eventId: "ev-zinteg",
    eventTitle: "Evento di prova",
    startAt: new Date(Date.now() + 3_600_000),
    eventUrl: "http://localhost:3000/dashboard/calendario?event=ev-zinteg",
    participantUserIds,
    createdByUserId,
  };
}

describe("notifiche tra aziende", () => {
  it("un evento di A con un partecipante di B: la riga e il bump sono solo di chi è in A", async () => {
    const a = await azienda("A", WEBHOOK_A);
    const b = await azienda("B", WEBHOOK_B);
    const creatoreA = await membro(a, "CreatoreA");
    const membroA = await membro(a, "MembroA");
    const utenteB = await membro(b, "UtenteB");

    await withOrganization(a, () => notifyUsers(evento([membroA, utenteB], creatoreA), { actorId: creatoreA }));

    const righe = await platformDb.notification.findMany({ where: { userId: { in: [membroA, utenteB] } } });
    expect(righe.map((r) => [r.userId, r.organizationId])).toEqual([[membroA, a]]);
    const topic = vi.mocked(publishTopic).mock.calls.map(([t]) => t);
    expect(topic).toContain(userTopic(membroA));
    expect(topic).not.toContain(userTopic(utenteB));
  });

  it("Discord: l'evento di A va sul webhook di A, quello di B sul webhook di B", async () => {
    const a = await azienda("A", WEBHOOK_A);
    const b = await azienda("B", WEBHOOK_B);
    const creatoreA = await membro(a, "CreatoreA");
    const creatoreB = await membro(b, "CreatoreB");
    const membroA = await membro(a, "MembroA");
    const membroB = await membro(b, "MembroB");

    await withOrganization(a, () => notifyUsers(evento([membroA], creatoreA), { actorId: creatoreA }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([WEBHOOK_A]);

    await withOrganization(b, () => notifyUsers(evento([membroB], creatoreB), { actorId: creatoreB }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([WEBHOOK_A, WEBHOOK_B]);
  });

  it("un'azienda senza Discord acceso non manda niente, anche se l'altra ce l'ha", async () => {
    const a = await azienda("A", WEBHOOK_A);
    const b = await azienda("B", WEBHOOK_B);
    await platformDb.organizationSettings.update({ where: { organizationId: b }, data: { discordEnabled: false } });
    const creatoreB = await membro(b, "CreatoreB");
    const membroB = await membro(b, "MembroB");

    await withOrganization(b, () => notifyUsers(evento([membroB], creatoreB), { actorId: creatoreB }));
    await new Promise((resolve) => setTimeout(resolve, 150)); // il lancio di Discord non è atteso

    expect(fetchMock).not.toHaveBeenCalled();
    expect(a).not.toBe(b);
  });
});
