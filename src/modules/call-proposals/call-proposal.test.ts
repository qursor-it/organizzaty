import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import {
  InvalidStateTransitionError,
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

// Moduli spenti dall'azienda: si decide nel test (vedi i test dei link pubblici).
const spenti = vi.hoisted(() => ({ moduli: [] as string[] }));
vi.mock("@/modules/settings/settings.service", () => ({
  isModuleDisabledForOrganization: vi.fn(async (m: string) => spenti.moduli.includes(m)),
}));
vi.mock("./call-proposal.repository");
vi.mock("@/modules/calendar/calendar.repository");
vi.mock("@/modules/notifications/notification.service", () => ({ notifyUsers: vi.fn() }));

import * as proposalRepo from "./call-proposal.repository";
import * as calendarRepo from "@/modules/calendar/calendar.repository";
import { notifyUsers } from "@/modules/notifications/notification.service";
import {
  addSlotsToProposal,
  getProposal,
  getPublicProposal,
  listPendingProposalsInRange,
  listProposals,
  cancelProposal,
  confirmSlot,
  createProposal,
  declineProposalPublic,
  selectSlotsPublic,
  voteOnSlot,
} from "./call-proposal.service";
import { listProposalsQuerySchema } from "./call-proposal.schema";
import type { CallProposalWithSlots } from "./call-proposal.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
const other: AuthUser = { id: "x9", role: Role.member, isActive: true };

const GIORNO = 86_400_000;

/**
 * Orari sempre nel futuro rispetto all'esecuzione: lo schema rifiuta gli slot
 * già passati, quindi date fisse nel test scadrebbero da sole col tempo.
 */
function slotFuturo(giorniAvanti: number) {
  const startAt = new Date(Date.now() + giorniAvanti * GIORNO);
  startAt.setUTCMinutes(0, 0, 0);
  return { startAt, endAt: new Date(startAt.getTime() + 1_800_000) };
}

/** Stessi orari in forma di input grezzo (ISO), come arrivano dalle action. */
function slotInput(giorniAvanti: number) {
  const { startAt, endAt } = slotFuturo(giorniAvanti);
  return { startAt: startAt.toISOString(), endAt: endAt.toISOString() };
}

function proposal(over: Partial<CallProposalWithSlots> = {}): CallProposalWithSlots {
  return {
    id: "cp1",
    title: "Call scoping",
    description: null,
    clientId: null,
    status: "pending",
    invitedUserIds: [],
    externalGuestEmails: [],
    publicToken: null,
    externalSelectedSlotIds: [],
    externalDeclinedAt: null,
    confirmedSlotId: null,
    confirmedEventId: null,
    createdById: "m1",
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    slots: [
      { id: "s1", ...slotFuturo(10), voterUserIds: [] },
      { id: "s2", ...slotFuturo(11), voterUserIds: [] },
    ],
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("createProposal", () => {
  it("un solo orario è una proposta valida", async () => {
    vi.mocked(proposalRepo.create).mockResolvedValue(proposal());
    await createProposal(member, { title: "X", slots: [slotInput(10)] });
    expect(proposalRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ slots: [expect.objectContaining({ startAt: expect.any(Date) })] }),
    );
  });

  it("zero orari non è una proposta", async () => {
    await expect(createProposal(member, { title: "X", slots: [] })).rejects.toThrow();
    expect(proposalRepo.create).not.toHaveBeenCalled();
  });

  it("rifiuta più di 5 slot", async () => {
    const slots = Array.from({ length: 6 }, (_, i) => slotInput(10 + i));
    await expect(createProposal(member, { title: "X", slots })).rejects.toThrow();
    expect(proposalRepo.create).not.toHaveBeenCalled();
  });

  it("rifiuta due orari candidati identici", async () => {
    await expect(
      createProposal(member, { title: "X", slots: [slotInput(10), slotInput(10)] }),
    ).rejects.toThrow();
    expect(proposalRepo.create).not.toHaveBeenCalled();
  });

  it("rifiuta un orario già passato", async () => {
    await expect(
      createProposal(member, { title: "X", slots: [slotInput(-3)] }),
    ).rejects.toThrow();
    expect(proposalRepo.create).not.toHaveBeenCalled();
  });

  it("un orario iniziato ma non ancora finito è ancora proponibile", async () => {
    // Caso reale: sono le 09:05 e propongo «oggi 09:00-10:00».
    vi.mocked(proposalRepo.create).mockResolvedValue(proposal());
    const startAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const endAt = new Date(Date.now() + 55 * 60_000).toISOString();
    await createProposal(member, { title: "X", slots: [{ startAt, endAt }] });
    expect(proposalRepo.create).toHaveBeenCalled();
  });

  it("rifiuta un orario che finisce prima di iniziare", async () => {
    const { startAt, endAt } = slotInput(10);
    await expect(
      createProposal(member, { title: "X", slots: [{ startAt: endAt, endAt: startAt }] }),
    ).rejects.toThrow();
    expect(proposalRepo.create).not.toHaveBeenCalled();
  });

  it("con destinatari invitati: notifica Discord", async () => {
    vi.mocked(proposalRepo.create).mockResolvedValue(
      proposal({ invitedUserIds: ["u1"] }),
    );
    await createProposal(member, {
      title: "Call scoping",
      invitedUserIds: ["u1"],
      slots: [slotInput(10), slotInput(11)],
    });
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_created", invitedUserIds: ["u1"] }),
      { actorId: "m1" },
    );
  });

  it("passa gli interessati esterni al repository", async () => {
    vi.mocked(proposalRepo.create).mockResolvedValue(
      proposal({ externalGuestEmails: ["ext@x.com"] }),
    );
    await createProposal(member, {
      title: "Call scoping",
      externalGuestEmails: ["ext@x.com"],
      slots: [slotInput(10), slotInput(11)],
    });
    expect(proposalRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ externalGuestEmails: ["ext@x.com"] }),
    );
  });

  it("notifica anche senza interessati interni taggati (link per votare)", async () => {
    vi.mocked(proposalRepo.create).mockResolvedValue(proposal());
    await createProposal(member, {
      title: "Call scoping",
      slots: [slotInput(10), slotInput(11)],
    });
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_created" }),
      { actorId: "m1" },
    );
  });
});

describe("voteOnSlot", () => {
  it("rifiuta uno slot non appartenente alla proposta", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    await expect(
      voteOnSlot(member, "cp1", { slotId: "nope", available: true }),
    ).rejects.toThrow();
    expect(proposalRepo.setVote).not.toHaveBeenCalled();
  });

  it("registra il voto disponibile", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    await voteOnSlot(member, "cp1", { slotId: "s1", available: true });
    expect(proposalRepo.setVote).toHaveBeenCalledWith("s1", "m1", true);
  });

  it("rifiuta il voto su una proposta non più pending", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal({ status: "confirmed" }));
    await expect(
      voteOnSlot(member, "cp1", { slotId: "s1", available: true }),
    ).rejects.toThrow();
  });

  it("senza interessati interni, nessuna auto-conferma anche se si vota disponibile", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal({ invitedUserIds: [] }));
    await voteOnSlot(member, "cp1", { slotId: "s1", available: true });
    expect(proposalRepo.claimPending).not.toHaveBeenCalled();
  });

  it("consenso non ancora unanime: nessuna auto-conferma", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({
        invitedUserIds: ["m1", "u2"],
        slots: [
          { id: "s1", ...slotFuturo(10), voterUserIds: [] },
        ],
      }),
    );
    await voteOnSlot(member, "cp1", { slotId: "s1", available: true });
    expect(proposalRepo.claimPending).not.toHaveBeenCalled();
  });

  it("ultimo voto disponibile che completa il consenso -> auto-conferma", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({
        invitedUserIds: ["m1", "u2"],
        slots: [
          { id: "s1", ...slotFuturo(10), voterUserIds: ["u2"] },
        ],
      }),
    );
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(true);
    vi.mocked(calendarRepo.create).mockResolvedValue({ id: "ev1" } as never);
    vi.mocked(proposalRepo.setConfirmedEvent).mockResolvedValue(proposal({ status: "confirmed" }));

    await voteOnSlot(member, "cp1", { slotId: "s1", available: true });

    expect(proposalRepo.claimPending).toHaveBeenCalledWith("cp1", "s1");
    expect(calendarRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ participantIds: expect.arrayContaining(["m1", "u2"]) }),
    );
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_confirmed" }),
      { actorId: "m1" },
    );
  });

  it("votare NON disponibile non innesca mai l'auto-conferma", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({
        invitedUserIds: ["m1"],
        slots: [
          { id: "s1", ...slotFuturo(10), voterUserIds: ["m1"] },
        ],
      }),
    );
    await voteOnSlot(member, "cp1", { slotId: "s1", available: false });
    expect(proposalRepo.claimPending).not.toHaveBeenCalled();
  });
});

describe("confirmSlot", () => {
  it("il creatore può confermare", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({ slots: [{ id: "s1", ...slotFuturo(10), voterUserIds: ["u1"] }] }),
    );
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(true);
    vi.mocked(calendarRepo.create).mockResolvedValue({ id: "ev1" } as never);
    vi.mocked(proposalRepo.setConfirmedEvent).mockResolvedValue(
      proposal({ status: "confirmed", confirmedEventId: "ev1" }),
    );

    await confirmSlot(member, "cp1", { slotId: "s1" });

    expect(calendarRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ participantIds: ["u1"] }),
    );
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_confirmed" }),
      { actorId: "m1" },
    );
  });

  it("un altro member non autore non può confermare", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    await expect(confirmSlot(other, "cp1", { slotId: "s1" })).rejects.toThrow();
    expect(proposalRepo.claimPending).not.toHaveBeenCalled();
  });

  it("passa gli interessati esterni della proposta all'evento creato", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({ externalGuestEmails: ["ext@x.com"] }),
    );
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(true);
    vi.mocked(calendarRepo.create).mockResolvedValue({ id: "ev1" } as never);
    vi.mocked(proposalRepo.setConfirmedEvent).mockResolvedValue(proposal({ status: "confirmed" }));

    await confirmSlot(member, "cp1", { slotId: "s1" });

    expect(calendarRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ externalGuestEmails: ["ext@x.com"] }),
    );
  });

  it("owner può confermare proposte altrui", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(true);
    vi.mocked(calendarRepo.create).mockResolvedValue({ id: "ev1" } as never);
    vi.mocked(proposalRepo.setConfirmedEvent).mockResolvedValue(proposal({ status: "confirmed" }));
    await confirmSlot(owner, "cp1", { slotId: "s1" });
    expect(proposalRepo.claimPending).toHaveBeenCalled();
  });

  it("senza voti, i partecipanti sono gli invitati", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({ invitedUserIds: ["u5"] }),
    );
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(true);
    vi.mocked(calendarRepo.create).mockResolvedValue({ id: "ev1" } as never);
    vi.mocked(proposalRepo.setConfirmedEvent).mockResolvedValue(proposal({ status: "confirmed" }));

    await confirmSlot(member, "cp1", { slotId: "s1" });

    expect(calendarRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ participantIds: ["u5"] }),
    );
  });

  it("se la rivendicazione fallisce (già confermata da un'altra richiesta) non crea l'evento", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(false);

    await expect(confirmSlot(member, "cp1", { slotId: "s1" })).rejects.toThrow();
    expect(calendarRepo.create).not.toHaveBeenCalled();
  });

  it("rifiuta la conferma se la proposta non è più pending", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal({ status: "cancelled" }));
    await expect(confirmSlot(member, "cp1", { slotId: "s1" })).rejects.toThrow();
    expect(proposalRepo.claimPending).not.toHaveBeenCalled();
  });
});

describe("cancelProposal", () => {
  it("il creatore può annullare", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    await cancelProposal(member, "cp1");
    expect(proposalRepo.cancel).toHaveBeenCalledWith("cp1");
  });

  it("un altro member non autore non può annullare", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    await expect(cancelProposal(other, "cp1")).rejects.toThrow();
  });
});

describe("selectSlotsPublic", () => {
  it("rifiuta uno slotId non appartenente alla proposta", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(proposal());
    await expect(selectSlotsPublic("tok", { slotIds: ["nope"] })).rejects.toThrow();
    expect(proposalRepo.setExternalSelection).not.toHaveBeenCalled();
  });

  it("sovrascrive la selezione esterna", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(proposal());
    await selectSlotsPublic("tok", { slotIds: ["s1", "s2"] });
    expect(proposalRepo.setExternalSelection).toHaveBeenCalledWith("cp1", ["s1", "s2"]);
  });
});

describe("declineProposalPublic", () => {
  it("marca il rifiuto e notifica Discord", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(
      proposal({ invitedUserIds: ["u1"] }),
    );
    await declineProposalPublic("tok");
    expect(proposalRepo.markExternalDeclined).toHaveBeenCalledWith("cp1");
    // Nessun actor autenticato (rifiuto pubblico via token): notifyUsers è
    // chiamato senza opts.actorId (nessuno da escludere).
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_declined" }),
    );
  });
});

describe("listProposals / getProposal / listPendingProposalsInRange", () => {
  const senzaAccesso: AuthUser = {
    id: "m9", role: Role.member, isActive: true,
    moduleAccess: { call_proposals: "none" },
  };

  it("chi non ha accesso al modulo è respinto prima della query", async () => {
    await expect(listProposals(senzaAccesso, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getProposal(senzaAccesso, "p1")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      listPendingProposalsInRange(senzaAccesso, new Date(), new Date()),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(proposalRepo.list).not.toHaveBeenCalled();
  });

  it("query assente usa i default di paginazione", async () => {
    vi.mocked(proposalRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listProposals(member, undefined);
    expect(proposalRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it("filtro stato e ricerca titolo vengono inoltrati al repository", async () => {
    vi.mocked(proposalRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listProposals(member, { status: "confirmed", search: "demo" });
    expect(proposalRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: "confirmed", search: "demo" }),
    );
  });

  it("un valore di stato non valido è rifiutato dallo schema", () => {
    expect(() => listProposalsQuerySchema.parse({ status: "bogus" })).toThrow();
  });

  it("proposta inesistente → NotFound", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(null);
    await expect(getProposal(member, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("la finestra temporale è inoltrata così com'è al repository", async () => {
    const from = new Date("2026-06-01T00:00:00Z");
    const to = new Date("2026-06-30T00:00:00Z");
    vi.mocked(proposalRepo.listPendingInRange).mockResolvedValue([]);
    await listPendingProposalsInRange(member, from, to);
    expect(proposalRepo.listPendingInRange).toHaveBeenCalledWith(from, to);
  });
});

describe("getPublicProposal — vista pubblica (senza autenticazione)", () => {
  it("token inesistente → NotFound", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(null);
    await expect(getPublicProposal("token-fasullo")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("con le proposte di call spente dall'azienda il link non esiste più", async () => {
    spenti.moduli = ["call_proposals"];
    try {
      await expect(getPublicProposal("token-valido")).rejects.toBeInstanceOf(NotFoundError);
      await expect(declineProposalPublic("token-valido")).rejects.toBeInstanceOf(NotFoundError);
      expect(proposalRepo.findByToken).not.toHaveBeenCalled();
    } finally {
      spenti.moduli = [];
    }
  });

  it("espone solo i campi pubblici: niente invitati interni né email dei guest", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(
      proposal({
        id: "p1",
        invitedUserIds: ["u1", "u2"],
        externalGuestEmails: ["cliente@x.com"],
      }),
    );
    const pubblica = await getPublicProposal("tok");
    expect(pubblica).toHaveProperty("id", "p1");
    expect(pubblica).not.toHaveProperty("invitedUserIds");
    expect(pubblica).not.toHaveProperty("externalGuestEmails");
    expect(pubblica).not.toHaveProperty("createdById");
  });

  it("degli slot espone solo id e orari", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(
      proposal({
        slots: [
          {
            id: "s1",
            startAt: new Date("2026-06-01T10:00:00Z"),
            endAt: new Date("2026-06-01T11:00:00Z"),
            proposalId: "p1",
            votes: [],
          } as never,
        ],
      }),
    );
    const pubblica = await getPublicProposal("tok");
    expect(pubblica.slots[0]).toEqual({
      id: "s1",
      startAt: new Date("2026-06-01T10:00:00Z"),
      endAt: new Date("2026-06-01T11:00:00Z"),
    });
  });
});

describe("addSlotsToProposal", () => {
  it("aggiunge orari a una proposta aperta e avvisa gli interessati", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal({ invitedUserIds: ["u1"] }));
    vi.mocked(proposalRepo.addSlots).mockResolvedValue(proposal({ invitedUserIds: ["u1"] }));

    await addSlotsToProposal(member, "cp1", { slots: [slotInput(20)] });

    expect(proposalRepo.addSlots).toHaveBeenCalledWith("cp1", [
      expect.objectContaining({ startAt: expect.any(Date), endAt: expect.any(Date) }),
    ]);
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_created", invitedUserIds: ["u1"] }),
      { actorId: "m1" },
    );
  });

  it("un rifiuto precedente viene azzerato: i nuovi orari riaprono la partita", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({ externalDeclinedAt: new Date() }),
    );
    vi.mocked(proposalRepo.addSlots).mockResolvedValue(proposal());
    await addSlotsToProposal(member, "cp1", { slots: [slotInput(20)] });
    expect(proposalRepo.clearExternalDecline).toHaveBeenCalledWith("cp1");
  });

  it("senza rifiuto precedente non tocca il campo", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    vi.mocked(proposalRepo.addSlots).mockResolvedValue(proposal());
    await addSlotsToProposal(member, "cp1", { slots: [slotInput(20)] });
    expect(proposalRepo.clearExternalDecline).not.toHaveBeenCalled();
  });

  it("il tetto di 5 vale sul totale, non sui soli nuovi orari", async () => {
    // 4 già presenti + 2 nuovi = 6: la somma sfonda il massimo.
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({
        slots: [10, 11, 12, 13].map((d, i) => ({ id: `s${i}`, ...slotFuturo(d), voterUserIds: [] })),
      }),
    );
    await expect(
      addSlotsToProposal(member, "cp1", { slots: [slotInput(20), slotInput(21)] }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(proposalRepo.addSlots).not.toHaveBeenCalled();
  });

  it("rifiuta un orario che è già tra i candidati", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    await expect(
      addSlotsToProposal(member, "cp1", { slots: [slotInput(10)] }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(proposalRepo.addSlots).not.toHaveBeenCalled();
  });

  it("rifiuta orari passati anche in aggiunta", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    await expect(
      addSlotsToProposal(member, "cp1", { slots: [slotInput(-2)] }),
    ).rejects.toThrow();
    expect(proposalRepo.addSlots).not.toHaveBeenCalled();
  });

  it("non si aggiungono orari a una proposta già confermata", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal({ status: "confirmed" }));
    await expect(
      addSlotsToProposal(member, "cp1", { slots: [slotInput(20)] }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    expect(proposalRepo.addSlots).not.toHaveBeenCalled();
  });

  it("un member che non è l'autore non può aggiungere orari", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    await expect(
      addSlotsToProposal(other, "cp1", { slots: [slotInput(20)] }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(proposalRepo.addSlots).not.toHaveBeenCalled();
  });

  it("proposta inesistente → NotFound", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(null);
    await expect(
      addSlotsToProposal(member, "x", { slots: [slotInput(20)] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("conferma: nessuno stato morto se l'evento non si crea", () => {
  it("se la creazione dell'evento fallisce la proposta torna pending", async () => {
    // Senza compensazione resterebbe "confirmed" senza confirmedEventId: non
    // più votabile, non più confermabile, non più annullabile.
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(true);
    vi.mocked(calendarRepo.create).mockRejectedValue(new Error("db giù"));

    await expect(confirmSlot(member, "cp1", { slotId: "s1" })).rejects.toThrow("db giù");

    expect(proposalRepo.releasePending).toHaveBeenCalledWith("cp1");
    expect(proposalRepo.setConfirmedEvent).not.toHaveBeenCalled();
    expect(notifyUsers).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_confirmed" }),
      expect.anything(),
    );
  });

  it("se la rivendicazione non passa non c'è niente da compensare", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(proposal());
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(false);
    await expect(confirmSlot(member, "cp1", { slotId: "s1" })).rejects.toThrow();
    expect(proposalRepo.releasePending).not.toHaveBeenCalled();
  });

  it("chi era invitato resta nell'evento anche se non ha votato", async () => {
    vi.mocked(proposalRepo.findById).mockResolvedValue(
      proposal({
        invitedUserIds: ["u1", "u2"],
        slots: [{ id: "s1", ...slotFuturo(10), voterUserIds: ["u2", "u3"] }],
      }),
    );
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(true);
    vi.mocked(calendarRepo.create).mockResolvedValue({ id: "ev1" } as never);
    vi.mocked(proposalRepo.setConfirmedEvent).mockResolvedValue(proposal({ status: "confirmed" }));

    await confirmSlot(member, "cp1", { slotId: "s1" });

    const { participantIds } = vi.mocked(calendarRepo.create).mock.calls[0][0];
    expect([...(participantIds ?? [])].sort()).toEqual(["u1", "u2", "u3"]);
  });
});

describe("selectSlotsPublic — risposta del destinatario esterno", () => {
  it("una selezione vuota è rifiutata (per dire di no c'è il pulsante apposta)", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(proposal());
    await expect(selectSlotsPublic("tok", { slotIds: [] })).rejects.toThrow();
    expect(proposalRepo.setExternalSelection).not.toHaveBeenCalled();
  });

  it("con più orari candidati avvisa gli interessati e lascia decidere l'organizzatore", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(proposal({ invitedUserIds: ["u1"] }));
    await selectSlotsPublic("tok", { slotIds: ["s1", "s2"] });

    expect(proposalRepo.setExternalSelection).toHaveBeenCalledWith("cp1", ["s1", "s2"]);
    expect(proposalRepo.claimPending).not.toHaveBeenCalled();
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_external_selected" }),
    );
  });

  it("orario unico accettato: conferma automatica con evento e notifica", async () => {
    const unico = proposal({
      invitedUserIds: ["u1"],
      slots: [{ id: "s1", ...slotFuturo(10), voterUserIds: [] }],
    });
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(unico);
    vi.mocked(proposalRepo.claimPending).mockResolvedValue(true);
    vi.mocked(calendarRepo.create).mockResolvedValue({ id: "ev1" } as never);
    vi.mocked(proposalRepo.setConfirmedEvent).mockResolvedValue(
      proposal({ status: "confirmed", confirmedEventId: "ev1" }),
    );

    const risultato = await selectSlotsPublic("tok", { slotIds: ["s1"] });

    expect(proposalRepo.claimPending).toHaveBeenCalledWith("cp1", "s1");
    expect(calendarRepo.create).toHaveBeenCalled();
    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "call_proposal_confirmed" }),
      expect.anything(),
    );
    expect(risultato.status).toBe("confirmed");
  });

  it("due orari candidati non si auto-confermano nemmeno scegliendone uno", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(proposal());
    await selectSlotsPublic("tok", { slotIds: ["s1"] });
    expect(proposalRepo.claimPending).not.toHaveBeenCalled();
  });

  it("una proposta già confermata non accetta altre risposte", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(proposal({ status: "confirmed" }));
    await expect(
      selectSlotsPublic("tok", { slotIds: ["s1"] }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    expect(proposalRepo.setExternalSelection).not.toHaveBeenCalled();
  });
});

describe("scadenza della proposta", () => {
  function scaduta() {
    return proposal({
      slots: [
        { id: "s1", ...slotFuturo(-5), voterUserIds: [] },
        { id: "s2", ...slotFuturo(-3), voterUserIds: [] },
      ],
    });
  }

  it("tutti gli orari passati: la vista pubblica la segnala scaduta", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(scaduta());
    const pubblica = await getPublicProposal("tok");
    expect(pubblica.expired).toBe(true);
  });

  it("basta un orario ancora futuro perché non sia scaduta", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(
      proposal({
        slots: [
          { id: "s1", ...slotFuturo(-5), voterUserIds: [] },
          { id: "s2", ...slotFuturo(3), voterUserIds: [] },
        ],
      }),
    );
    expect((await getPublicProposal("tok")).expired).toBe(false);
  });

  it("una proposta confermata non è «scaduta», comunque siano gli orari", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(
      proposal({ ...scaduta(), status: "confirmed", confirmedSlotId: "s1" }),
    );
    expect((await getPublicProposal("tok")).expired).toBe(false);
  });

  it("scaduta: il server rifiuta sia la selezione sia il rifiuto", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(scaduta());
    await expect(
      selectSlotsPublic("tok", { slotIds: ["s1"] }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    await expect(declineProposalPublic("tok")).rejects.toBeInstanceOf(
      InvalidStateTransitionError,
    );
    expect(proposalRepo.setExternalSelection).not.toHaveBeenCalled();
    expect(proposalRepo.markExternalDeclined).not.toHaveBeenCalled();
  });

  it("gli orari escono in ordine cronologico, non di inserimento", async () => {
    vi.mocked(proposalRepo.findByToken).mockResolvedValue(
      proposal({
        slots: [
          { id: "tardi", ...slotFuturo(20), voterUserIds: [] },
          { id: "presto", ...slotFuturo(2), voterUserIds: [] },
        ],
      }),
    );
    const pubblica = await getPublicProposal("tok");
    expect(pubblica.slots.map((s) => s.id)).toEqual(["presto", "tardi"]);
  });
});
