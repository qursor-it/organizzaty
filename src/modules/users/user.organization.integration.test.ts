import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import * as dashboardRepo from "@/modules/dashboard/dashboard.repository";
import * as timelineRepo from "@/modules/timeline/timeline.repository";
import * as userRepo from "./user.repository";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * `User` non ha azienda (l'appartenenza è la membership): l'estensione non lo
 * filtra, quindi ogni query sugli utenti passa dalla membership. Un utente
 * dell'azienda A non deve comparire dentro l'azienda B.
 */

const orgIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  await platformDb.timelineEvent.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.task.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userProfile.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function utenteIn(nome: string) {
  const o = await createTestOrganization({ data: { name: `ZIntegTest Utenti ${nome}` } });
  orgIds.push(o.id);
  const u = await platformDb.user.create({
    data: {
      name: `ZIntegTest Utente ${nome}`,
      email: `zinteg.${nome.toLowerCase()}.${randomUUID()}@test.local`,
      memberships: { create: { organizationId: o.id, role: "member" } },
      profile: { create: {} },
    },
  });
  userIds.push(u.id);
  return { orgId: o.id, userId: u.id };
}

describe("query sugli utenti per azienda", () => {
  it("filterActiveIds, findNotificationProfiles e listUserNames non vedono gli utenti di un'altra azienda", async () => {
    const a = await utenteIn("A");
    const b = await utenteIn("B");

    await withOrganization(b.orgId, async () => {
      expect(await userRepo.filterActiveIds([a.userId, b.userId])).toEqual([b.userId]);
      expect((await userRepo.findNotificationProfiles([a.userId, b.userId])).map((p) => p.id)).toEqual([b.userId]);
      const nomi = (await userRepo.listUserNames()).map((u) => u.id);
      expect(nomi).toContain(b.userId);
      expect(nomi).not.toContain(a.userId);
    });
  });

  it("dashboard (carico degli altri) e timeline non risolvono il nome di un utente di un'altra azienda", async () => {
    const a = await utenteIn("A");
    const b = await utenteIn("B");
    await platformDb.task.create({
      data: { organizationId: b.orgId, code: `ZT-${Date.now()}`, title: "ZIntegTest task", assignedToId: a.userId },
    });
    await platformDb.timelineEvent.create({
      data: {
        organizationId: b.orgId,
        entityType: "Invoice",
        entityId: "zinteg-entita",
        type: "test_event",
        title: "evento",
        occurredAt: new Date("2001-03-01T10:00:00Z"),
        createdById: a.userId,
      },
    });

    await withOrganization(b.orgId, async () => {
      const carico = await dashboardRepo.othersWorkload(b.userId, new Date());
      expect(carico.map((r) => r.name)).toEqual(["Ex membro"]);

      const eventi = await timelineRepo.listForEntities([{ entityType: "Invoice", entityId: "zinteg-entita" }], 10);
      expect(eventi.map((e) => e.createdByName)).toEqual(["Ex membro"]);
    });
  });
});
