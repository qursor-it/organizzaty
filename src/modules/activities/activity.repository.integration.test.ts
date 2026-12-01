import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import * as activityRepo from "./activity.repository";

/**
 * Repository attività su PostgreSQL reale: isolamento per proprietario,
 * finestre di date delle viste, ordine delle nuove. Cleanup per proprietario.
 */

const stamp = Date.now();
const me = `integ-act-me-${stamp}`;
const other = `integ-act-other-${stamp}`;

afterEach(async () => {
  await prisma.activity.deleteMany({ where: { ownerId: { in: [me, other] } } });
});

describe("activity.repository", () => {
  it("l'attività di un altro utente non si legge, non si modifica e non si cancella", async () => {
    const altrui = await activityRepo.create(other, { title: "Sua" });

    expect(await activityRepo.findOwned(me, altrui.id)).toBeNull();
    await expect(activityRepo.update(me, altrui.id, { title: "Mia" })).rejects.toThrow();
    await activityRepo.softDelete(me, altrui.id);
    await activityRepo.reorder(me, [altrui.id]);

    expect(await activityRepo.findOwned(other, altrui.id)).toMatchObject({ title: "Sua", sortOrder: 0 });
  });

  it("le viste filtrano per scadenza, completamento e cancellazione", async () => {
    const scaduta = await activityRepo.create(me, { title: "Scaduta", dueAt: new Date("2026-11-01T23:00:00Z") });
    const oggi = await activityRepo.create(me, { title: "Oggi", dueAt: new Date("2026-11-06T09:00:00Z") });
    await activityRepo.create(me, { title: "Domani", dueAt: new Date("2026-11-06T23:00:00Z") });
    const inbox = await activityRepo.create(me, { title: "Senza data" });
    const fatta = await activityRepo.create(me, { title: "Fatta", dueAt: new Date("2026-11-06T09:00:00Z"), completedAt: new Date() });
    const cancellata = await activityRepo.create(me, { title: "Cancellata" });
    await activityRepo.softDelete(me, cancellata.id);
    await activityRepo.create(other, { title: "Altrui", dueAt: new Date("2026-11-06T09:00:00Z") });

    const endOfToday = new Date("2026-11-06T23:00:00Z");
    expect((await activityRepo.listOpenDue(me, null, endOfToday)).map((a) => a.id)).toEqual([scaduta.id, oggi.id]);
    expect((await activityRepo.listOpenDue(me, new Date("2026-11-05T23:00:00Z"), endOfToday)).map((a) => a.id)).toEqual([oggi.id]);
    expect((await activityRepo.listInbox(me)).map((a) => a.id)).toEqual([inbox.id]);
    expect((await activityRepo.listCompleted(me, 10)).map((a) => a.id)).toEqual([fatta.id]);
    expect(await activityRepo.countOpen(me, endOfToday)).toEqual({ due: 2, inbox: 1 });
  });

  it("promemoria: prende solo quelli scaduti, non inviati, su attività aperte; la prenotazione vale una volta", async () => {
    const now = new Date("2026-11-06T10:00:00Z");
    const scaduto = await activityRepo.create(me, { title: "Scaduto", reminderAt: new Date("2026-11-06T09:00:00Z") });
    await activityRepo.create(me, { title: "Futuro", reminderAt: new Date("2026-11-06T11:00:00Z") });
    await activityRepo.create(me, { title: "Inviato", reminderAt: new Date("2026-11-06T09:00:00Z"), reminderSentAt: now });
    await activityRepo.create(me, { title: "Completato", reminderAt: new Date("2026-11-06T09:00:00Z"), completedAt: now });

    const due = (await activityRepo.findDueReminders(now, 50)).filter((a) => a.ownerId === me);
    expect(due.map((a) => a.id)).toEqual([scaduto.id]);
    expect(await activityRepo.claimReminders([scaduto.id], now)).toEqual([scaduto.id]);
    expect(await activityRepo.claimReminders([scaduto.id], now)).toEqual([]);
  });

  it("le nuove vanno in fondo e il riordino riscrive le posizioni", async () => {
    const a = await activityRepo.create(me, { title: "A" });
    const b = await activityRepo.create(me, { title: "B" });
    expect([a.sortOrder, b.sortOrder]).toEqual([0, 1]);

    await activityRepo.reorder(me, [b.id, a.id]);
    expect((await activityRepo.listInbox(me)).map((x) => x.title)).toEqual(["B", "A"]);
  });
});
