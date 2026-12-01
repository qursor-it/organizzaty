import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import * as calendarRepo from "./calendar.repository";
import { listEventsQuerySchema } from "./calendar.schema";

/**
 * Integration test del filtro progetto di list(): la card «Prossime scadenze»
 * della pagina progetto legge da qui gli eventi del progetto. Cleanup per id,
 * come gli altri integration test sul DB condiviso.
 */

const eventIds: string[] = [];

afterEach(async () => {
  await prisma.calendarEvent.deleteMany({ where: { id: { in: eventIds } } });
  eventIds.length = 0;
});

async function createEvent(title: string, projectId: string | null) {
  const e = await prisma.calendarEvent.create({
    data: {
      title,
      projectId,
      startAt: new Date("2026-09-24T08:00:00Z"),
      endAt: new Date("2026-09-24T09:00:00Z"),
    },
  });
  eventIds.push(e.id);
  return e;
}

describe("calendar.repository list() — filtro progetto", () => {
  it("con projectId restituisce solo gli eventi di quel progetto", async () => {
    const projectId = `integ-proj-${Date.now()}`;
    const mio = await createEvent("Call SAL", projectId);
    await createEvent("Altro", null);

    const res = await calendarRepo.list(listEventsQuerySchema.parse({ projectId }));
    expect(res.items.map((e) => e.id)).toEqual([mio.id]);
  });
});

describe("calendar.repository listForUser() — eventi della vista Attività", () => {
  const me = `integ-me-${Date.now()}`;
  const from = new Date("2026-09-24T00:00:00Z");
  const to = new Date("2026-09-25T00:00:00Z");

  async function event(
    title: string,
    startAt: string,
    endAt: string,
    opts: { createdById?: string; status?: "invited" | "accepted" | "declined" | "tentative" } = {},
  ) {
    const e = await prisma.calendarEvent.create({
      data: {
        title,
        startAt: new Date(startAt),
        endAt: new Date(endAt),
        createdById: opts.createdById ?? null,
        participants: opts.status ? { create: [{ userId: me, status: opts.status }] } : undefined,
      },
    });
    eventIds.push(e.id);
    return e;
  }

  it("prende partecipazioni non rifiutate, eventi creati e quelli su più giorni; esclude i rifiutati", async () => {
    const invitato = await event("Invito", "2026-09-24T08:00:00Z", "2026-09-24T09:00:00Z", { status: "invited" });
    const creato = await event("Creato", "2026-09-24T10:00:00Z", "2026-09-24T11:00:00Z", { createdById: me });
    const multi = await event("Fiera", "2026-09-23T00:00:00Z", "2026-09-25T22:00:00Z", { status: "tentative" });
    await event("Rifiutato", "2026-09-24T12:00:00Z", "2026-09-24T13:00:00Z", { status: "declined" });
    await event("Creato e rifiutato", "2026-09-24T12:00:00Z", "2026-09-24T13:00:00Z", { createdById: me, status: "declined" });
    await event("Di altri", "2026-09-24T12:00:00Z", "2026-09-24T13:00:00Z", { createdById: "altro" });
    await event("Fuori finestra", "2026-09-26T08:00:00Z", "2026-09-26T09:00:00Z", { status: "accepted" });

    const res = await calendarRepo.listForUser(me, from, to);
    expect(res.map((e) => e.id)).toEqual([multi.id, invitato.id, creato.id]);
  });
});
