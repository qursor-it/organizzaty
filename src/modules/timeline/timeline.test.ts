import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./timeline.repository");
vi.mock("@/modules/notes/note.repository");
vi.mock("@/modules/tasks/task.repository");

import * as timelineRepo from "./timeline.repository";
import * as noteRepo from "@/modules/notes/note.repository";
import * as taskRepo from "@/modules/tasks/task.repository";
import type { TimelineEventData } from "./timeline.types";
import {
  getClientTimeline,
  getDocumentTimeline,
  recordTimelineEvent,
} from "./timeline.service";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

beforeEach(() => vi.clearAllMocks());

describe("recordTimelineEvent", () => {
  it("inserisce l'evento", async () => {
    await recordTimelineEvent({
      entityType: "Client",
      entityId: "c1",
      clientId: "c1",
      type: "client_created",
      title: "Cliente creato",
    });
    expect(timelineRepo.insert).toHaveBeenCalledOnce();
  });

  it("best-effort: non rilancia se il repo fallisce", async () => {
    vi.mocked(timelineRepo.insert).mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      recordTimelineEvent({
        entityType: "Client",
        entityId: "c1",
        type: "client_created",
        title: "x",
      }),
    ).resolves.toBeUndefined();
    spy.mockRestore();
  });
});

describe("getClientTimeline", () => {
  it("owner vede tutti gli eventi (nessun tipo escluso)", async () => {
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([]);
    await getClientTimeline(owner, "c1");
    expect(timelineRepo.listForClient).toHaveBeenCalledWith("c1", []);
  });

  it("member esclude gli eventi economici", async () => {
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([]);
    await getClientTimeline(member, "c1");
    const args = vi.mocked(timelineRepo.listForClient).mock.calls[0];
    expect(args[1]).toContain("payment_received");
    expect(args[1]).toContain("invoice_created");
  });

  it("chi non ha lettura sui preventivi esclude gli eventi quote_*", async () => {
    const noQuotes: AuthUser = {
      id: "m2",
      role: Role.member,
      isActive: true,
      moduleAccess: { quotes: "none" },
    };
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([]);
    await getClientTimeline(noQuotes, "c1");
    const args = vi.mocked(timelineRepo.listForClient).mock.calls[0];
    expect(args[1]).toContain("quote_created");
    expect(args[1]).toContain("quote_status_changed");
  });

  it("senza lettura su note, calendario e lead i loro eventi non arrivano", async () => {
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([]);
    await getClientTimeline(
      { ...member, moduleAccess: { quotes: "read", invoices: "read", payments: "read", money: "read", communications: "read", notes: "none", calendar: "none", leads: "none" } },
      "c1",
    );
    expect(vi.mocked(timelineRepo.listForClient).mock.calls[0][1]).toEqual([
      "note_created",
      "knowledge_created",
      "calendar_event_created",
      "lead_converted",
    ]);
  });

  it("chi non ha accesso ai clienti non può leggere la timeline", async () => {
    const noClients: AuthUser = {
      id: "m3",
      role: Role.member,
      isActive: true,
      moduleAccess: { clients: "none" },
    };
    await expect(getClientTimeline(noClients, "c1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(timelineRepo.listForClient).not.toHaveBeenCalled();
  });
});

describe("getClientTimeline — privacy delle note nella timeline", () => {
  function evento(over: Partial<TimelineEventData> = {}): TimelineEventData {
    return {
      id: "e1",
      entityType: "Note",
      entityId: "n1",
      clientId: "c1",
      type: "note_created",
      title: "Nota",
      description: "estratto del contenuto",
      occurredAt: new Date(),
      createdById: "u1",
      createdByName: null,
      ...over,
    };
  }

  it("senza eventi nota non interroga affatto la visibilità (nessuna query inutile)", async () => {
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([
      evento({ id: "e2", type: "client_created", entityType: "Client", entityId: "c1" }),
    ]);
    const events = await getClientTimeline(owner, "c1");
    expect(events).toHaveLength(1);
    expect(noteRepo.visibleIds).not.toHaveBeenCalled();
  });

  // Stesso trattamento per le due sezioni: una voce di Knowledge Base nasce
  // pubblica ma può essere resa privata come qualsiasi nota, e il suo evento
  // copia comunque titolo ed estratto del contenuto.
  it.each(["note_created", "knowledge_created"])(
    "nasconde l'evento %s di una nota privata altrui (titolo ed estratto non trapelano)",
    async (type) => {
      vi.mocked(timelineRepo.listForClient).mockResolvedValue([
        evento({ id: "e1", entityId: "n1", type }),
        evento({ id: "e2", entityId: "n2", type }),
      ]);
      vi.mocked(noteRepo.visibleIds).mockResolvedValue(new Set(["n2"]));
      const events = await getClientTimeline(owner, "c1");
      expect(events.map((e) => e.id)).toEqual(["e2"]);
    },
  );

  it("la visibilità è chiesta per l'attore corrente e solo per gli id delle note", async () => {
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([
      evento({ id: "e1", entityId: "n1" }),
      evento({ id: "e3", type: "client_updated", entityType: "Client", entityId: "c1" }),
    ]);
    vi.mocked(noteRepo.visibleIds).mockResolvedValue(new Set(["n1"]));
    await getClientTimeline(member, "c1");
    expect(noteRepo.visibleIds).toHaveBeenCalledWith(member.id, ["n1"]);
  });

  it("gli eventi non-nota non vengono mai filtrati dalla visibilità delle note", async () => {
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([
      evento({ id: "e1", entityId: "n1" }),
      evento({ id: "e3", type: "task_completed", entityType: "Task", entityId: "t1" }),
    ]);
    vi.mocked(noteRepo.visibleIds).mockResolvedValue(new Set());
    vi.mocked(taskRepo.accessInfoByIds).mockResolvedValue(new Map([["t1", { ownerId: null, assignedToId: null }]]));
    const events = await getClientTimeline(owner, "c1");
    expect(events.map((e) => e.id)).toEqual(["e3"]);
  });

  it("nasconde l'evento di un task privato altrui o non piu' rintracciabile, lascia quello pubblico e il proprio", async () => {
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([
      evento({ id: "p", type: "task_completed", entityType: "Task", entityId: "privato" }),
      evento({ id: "m", type: "task_completed", entityType: "Task", entityId: "mio" }),
      evento({ id: "u", type: "task_completed", entityType: "Task", entityId: "pubblico" }),
      evento({ id: "x", type: "task_completed", entityType: "Task", entityId: "sparito" }),
    ]);
    vi.mocked(taskRepo.accessInfoByIds).mockResolvedValue(
      new Map([
        ["privato", { ownerId: "altro", assignedToId: null }],
        ["mio", { ownerId: member.id, assignedToId: null }],
        ["pubblico", { ownerId: null, assignedToId: null }],
      ]),
    );
    const events = await getClientTimeline({ ...member, moduleAccess: { clients: "read", tasks: "read" } }, "c1");
    expect(events.map((e) => e.id)).toEqual(["m", "u"]);
  });

  it("un evento con type note_created ma entityType diverso non è trattato come nota", async () => {
    vi.mocked(timelineRepo.listForClient).mockResolvedValue([
      evento({ id: "e4", type: "note_created", entityType: "Task", entityId: "t1" }),
    ]);
    vi.mocked(taskRepo.accessInfoByIds).mockResolvedValue(new Map([["t1", { ownerId: null, assignedToId: null }]]));
    const events = await getClientTimeline(owner, "c1");
    expect(events).toHaveLength(1);
    expect(noteRepo.visibleIds).not.toHaveBeenCalled();
  });
});

describe("getDocumentTimeline", () => {
  const refs = [
    { entityType: "Quote", entityId: "q1" },
    { entityType: "Invoice", entityId: "i1" },
    { entityType: "Payment", entityId: "p1" },
  ] as const;

  it("owner legge la storia di tutti i documenti richiesti", async () => {
    vi.mocked(timelineRepo.listForEntities).mockResolvedValue([]);
    await getDocumentTimeline(owner, [...refs]);
    expect(timelineRepo.listForEntities).toHaveBeenCalledWith([...refs]);
  });

  it("ogni documento passa solo con la lettura del proprio modulo", async () => {
    // Il member di default legge i preventivi ma non fatture e incassi.
    vi.mocked(timelineRepo.listForEntities).mockResolvedValue([]);
    await getDocumentTimeline(member, [...refs]);
    expect(timelineRepo.listForEntities).toHaveBeenCalledWith([refs[0]]);
  });
});
