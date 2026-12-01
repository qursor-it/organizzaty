import { describe, it, expect, vi, beforeEach } from "vitest";
import { ParticipantStatus, Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./calendar.repository");
vi.mock("@/modules/projects/project.service", () => ({ assertProjectOfClient: vi.fn() }));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
vi.mock("@/modules/notifications/notification.service", () => ({ notifyUsers: vi.fn() }));

import * as calendarRepo from "./calendar.repository";
import { assertProjectOfClient } from "@/modules/projects/project.service";
import { notifyUsers } from "@/modules/notifications/notification.service";
import {
  createEvent,
  deleteEvent,
  getEvent,
  listEvents,
  respondToEvent,
  updateEvent,
} from "./calendar.service";
import type { CalendarEventWithParticipants } from "./calendar.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
const other: AuthUser = { id: "x9", role: Role.member, isActive: true };

function event(over: Partial<CalendarEventWithParticipants> = {}): CalendarEventWithParticipants {
  return {
    id: "ev1",
    title: "Riunione",
    description: null,
    startAt: new Date("2026-06-01T10:00:00Z"),
    endAt: new Date("2026-06-01T11:00:00Z"),
    allDay: false,
    clientId: null,
    leadId: null,
    projectId: null,
    externalGuestEmails: [],
    createdById: "m1",
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    participants: [],
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("createEvent", () => {
  it("rifiuta startAt >= endAt", async () => {
    await expect(
      createEvent(member, {
        title: "X",
        startAt: "2026-06-01T11:00:00Z",
        endAt: "2026-06-01T10:00:00Z",
      }),
    ).rejects.toThrow();
  });

  it("evento generico (senza link) valido, anche per member", async () => {
    vi.mocked(calendarRepo.create).mockResolvedValue(event());
    const ev = await createEvent(member, {
      title: "Riunione",
      startAt: "2026-06-01T10:00:00Z",
      endAt: "2026-06-01T11:00:00Z",
    });
    expect(ev.id).toBe("ev1");
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("con partecipanti: notifica Discord per tutti", async () => {
    vi.mocked(calendarRepo.create).mockResolvedValue(
      event({
        participants: [
          { id: "p1", userId: "u1", status: "invited" },
          { id: "p2", userId: "u2", status: "invited" },
        ],
      }),
    );
    await createEvent(member, {
      title: "Riunione",
      startAt: "2026-06-01T10:00:00Z",
      endAt: "2026-06-01T11:00:00Z",
      participantIds: ["u1", "u2"],
    });
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "calendar_event_participants",
        participantUserIds: ["u1", "u2"],
        createdByUserId: "m1",
        eventUrl: expect.stringContaining("/dashboard/calendario?event=ev1"),
      }),
      { actorId: "m1" },
    );
  });
});

describe("updateEvent", () => {
  it("aggiungere un partecipante notifica solo lui, non chi c'era già", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(
      event({ participants: [{ id: "p1", userId: "u1", status: "invited" }] }),
    );
    vi.mocked(calendarRepo.update).mockResolvedValue(
      event({
        participants: [
          { id: "p1", userId: "u1", status: "invited" },
          { id: "p2", userId: "u2", status: "invited" },
        ],
      }),
    );
    await updateEvent(owner, "ev1", { participantIds: ["u1", "u2"] });
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "calendar_event_participants",
        participantUserIds: ["u2"],
      }),
      { actorId: "o1" },
    );
  });

  it("aggiornamento senza toccare participantIds non notifica", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(
      event({ participants: [{ id: "p1", userId: "u1", status: "invited" }] }),
    );
    vi.mocked(calendarRepo.update).mockResolvedValue(event());
    await updateEvent(owner, "ev1", { title: "Nuovo titolo" });
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("rimuovere un partecipante (nessuno nuovo) non notifica", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(
      event({
        participants: [
          { id: "p1", userId: "u1", status: "invited" },
          { id: "p2", userId: "u2", status: "invited" },
        ],
      }),
    );
    vi.mocked(calendarRepo.update).mockResolvedValue(
      event({ participants: [{ id: "p1", userId: "u1", status: "invited" }] }),
    );
    await updateEvent(owner, "ev1", { participantIds: ["u1"] });
    expect(notifyUsers).not.toHaveBeenCalled();
  });
});

describe("deleteEvent", () => {
  it("l'autore può cancellare", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(event({ createdById: "m1" }));
    await deleteEvent(member, "ev1");
    expect(calendarRepo.softDelete).toHaveBeenCalledWith("ev1");
  });

  it("owner può cancellare eventi altrui", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(event({ createdById: "m1" }));
    await deleteEvent(owner, "ev1");
    expect(calendarRepo.softDelete).toHaveBeenCalled();
  });

  it("un altro member non autore non può cancellare", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(event({ createdById: "m1" }));
    await expect(deleteEvent(other, "ev1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("evento inesistente → NotFound", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(null);
    await expect(deleteEvent(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("listEvents / getEvent", () => {
  it("chi non ha accesso al calendario è respinto prima della query", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { calendar: "none" } };
    await expect(listEvents(senzaAccesso, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(getEvent(senzaAccesso, "ev1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(calendarRepo.list).not.toHaveBeenCalled();
  });

  it("il calendario è accessibile a tutti i ruoli attivi (default 'write')", async () => {
    vi.mocked(calendarRepo.list).mockResolvedValue({
      items: [event()], total: 1, page: 1, pageSize: 20,
    });
    await expect(listEvents(member, {})).resolves.toMatchObject({ total: 1 });
  });

  // Alimenta la card «Prossimi eventi» della scheda cliente: il taglio "da
  // adesso in poi" è tutto nella query (from + ordinamento startAt asc del
  // repository), non un filtro applicativo a valle.
  it("prossimi eventi di un cliente: clientId e 'from' arrivano al repository", async () => {
    vi.mocked(calendarRepo.list).mockResolvedValue({
      items: [], total: 0, page: 1, pageSize: 3,
    });
    const from = new Date("2026-06-01T08:00:00Z");
    await listEvents(member, { clientId: "c1", from, pageSize: 3 });
    expect(calendarRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "c1", from, pageSize: 3 }),
    );
  });

  it("query assente usa i default di paginazione", async () => {
    vi.mocked(calendarRepo.list).mockResolvedValue({
      items: [], total: 0, page: 1, pageSize: 20,
    });
    await listEvents(member, undefined);
    expect(calendarRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it("evento inesistente → NotFound", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(null);
    await expect(getEvent(member, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("owner ottiene l'evento con i partecipanti", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(event());
    await expect(getEvent(owner, "ev1")).resolves.toMatchObject({ id: "ev1" });
  });
});

describe("respondToEvent", () => {
  it("chi non ha accesso al calendario non può rispondere", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { calendar: "none" } };
    await expect(
      respondToEvent(senzaAccesso, "ev1", ParticipantStatus.accepted),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(calendarRepo.setParticipantStatus).not.toHaveBeenCalled();
  });

  it("evento inesistente → NotFound, nessuna risposta registrata", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(null);
    await expect(
      respondToEvent(member, "x", ParticipantStatus.accepted),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(calendarRepo.setParticipantStatus).not.toHaveBeenCalled();
  });

  // respondToEvent inoltra lo status senza diramare (nessun `if` su di esso:
  // vedi calendar.service.ts), quindi "accepted" e "declined" sono lo stesso
  // ramo — un solo test basta, con un attore diverso da member/owner per non
  // dipendere da un id "speciale".
  it("ognuno risponde SOLO per sé: l'id usato è quello dell'attore, qualunque sia lo status", async () => {
    vi.mocked(calendarRepo.findById).mockResolvedValue(event());
    await respondToEvent(other, "ev1", ParticipantStatus.declined);
    expect(calendarRepo.setParticipantStatus).toHaveBeenCalledWith(
      "ev1",
      other.id,
      ParticipantStatus.declined,
    );
  });
});

describe("evento collegato a un progetto", () => {
  it("il progetto è verificato sul cliente, e se non torna nulla viene salvato", async () => {
    vi.mocked(assertProjectOfClient).mockRejectedValueOnce(new ValidationError("x"));
    await expect(
      createEvent(owner, {
        title: "Call SAL",
        startAt: "2026-06-01T10:00:00Z",
        endAt: "2026-06-01T11:00:00Z",
        clientId: "c1",
        projectId: "p1",
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(assertProjectOfClient).toHaveBeenCalledWith("p1", "c1");
    expect(calendarRepo.create).not.toHaveBeenCalled();
  });
});
