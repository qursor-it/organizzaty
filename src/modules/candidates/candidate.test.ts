import { beforeEach, describe, expect, it, vi } from "vitest";
import { CandidateStatus, InterviewStatus, Role } from "@/generated/prisma/client";
import { ConflictError, NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./candidate.repository");
vi.mock("@/modules/users/user.repository", () => ({
  filterActiveIds: vi.fn(async (ids: string[]) => ids.filter((id) => id !== "ex-collega")),
}));
vi.mock("@/modules/calendar/calendar.service", () => ({ createEvent: vi.fn() }));
// Mock parziale: `auditActor` è puro e va tenuto vero.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));

import { writeAuditLog } from "@/modules/audit/audit.service";
import { createEvent } from "@/modules/calendar/calendar.service";
import * as userRepo from "@/modules/users/user.repository";
import * as candidateRepo from "./candidate.repository";
import {
  createCandidate,
  createInterview,
  deleteCandidate,
  deleteInterview,
  listCandidates,
  listInterviews,
  rateInterview,
  updateInterview,
} from "./candidate.service";
import type { CandidateData, InterviewData, InterviewWithRatings, RatingRow } from "./candidate.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
const lettore: AuthUser = { ...member, id: "r1", moduleAccess: { candidates: "read" } };
const intervistatore: AuthUser = { ...member, id: "w1", moduleAccess: { candidates: "write", calendar: "write" } };

function candidate(over: Partial<CandidateData> = {}): CandidateData {
  return {
    id: "c1",
    firstName: "Giulia",
    lastName: "Bianchi",
    email: "giulia@example.com",
    phone: null,
    position: "Sviluppatrice",
    source: null,
    profileUrl: null,
    status: CandidateStatus.new,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

function interview(over: Partial<InterviewData> = {}): InterviewData {
  return {
    id: "i1",
    candidateId: "c1",
    title: "Primo colloquio",
    scheduledAt: null,
    durationMinutes: null,
    location: null,
    status: InterviewStatus.scheduled,
    interviewerIds: [],
    notes: null,
    calendarEventId: null,
    createdAt: new Date(),
    ...over,
  };
}

function rating(userId: string, score: number, interviewId = "i1"): RatingRow {
  return { interviewId, userId, score, comment: null, updatedAt: new Date() };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(candidateRepo.findById).mockResolvedValue(candidate());
  vi.mocked(candidateRepo.findInterviewById).mockResolvedValue(interview());
  vi.mocked(candidateRepo.createInterview).mockImplementation(async (candidateId, data) =>
    interview({ candidateId, ...data, scheduledAt: data.scheduledAt ?? null }),
  );
});

describe("permessi del modulo candidates", () => {
  it("i member partono esclusi: nemmeno l'elenco", async () => {
    await expect(listCandidates(member, {})).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("la sola lettura non crea candidati", async () => {
    await expect(createCandidate(lettore, { firstName: "Luca" })).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it.each([
    ["candidato", () => deleteCandidate(intervistatore, "c1")],
    ["colloquio", () => deleteInterview(intervistatore, "i1")],
  ])("eliminare un %s richiede la gestione", async (_, run) => {
    await expect(run()).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("voti nascosti finché non hai votato", () => {
  const conVoti = (ratings: RatingRow[]): InterviewWithRatings => ({ ...interview(), ratings });

  it("chi può votare e non l'ha fatto vede solo quanti sono", async () => {
    vi.mocked(candidateRepo.listInterviews).mockResolvedValue([conVoti([rating("o1", 4), rating("x", 2)])]);
    const [view] = await listInterviews(intervistatore, "c1");
    expect(view).toMatchObject({ ratingsHidden: true, ratingCount: 2, averageScore: null, ratings: [], myRating: null });
  });

  it("dopo il suo voto vede anche quelli degli altri", async () => {
    vi.mocked(candidateRepo.listInterviews).mockResolvedValue([conVoti([rating("o1", 4), rating("w1", 2)])]);
    const [view] = await listInterviews(intervistatore, "c1");
    expect(view).toMatchObject({ ratingsHidden: false, averageScore: 3, myRating: { score: 2 } });
    expect(view.ratings).toHaveLength(2);
  });

  it("chi non vota (sola lettura) li vede subito", async () => {
    vi.mocked(candidateRepo.listInterviews).mockResolvedValue([conVoti([rating("o1", 5)])]);
    const [view] = await listInterviews(lettore, "c1");
    expect(view).toMatchObject({ ratingsHidden: false, averageScore: 5 });
  });

  it("nell'elenco la media conta solo i colloqui di cui vedi i voti", async () => {
    vi.mocked(candidateRepo.list).mockResolvedValue({
      rows: [{ ...candidate(), interviewCount: 2, nextInterviewAt: null }],
      total: 1,
    });
    vi.mocked(candidateRepo.listRatingsForCandidates).mockResolvedValue([
      { ...rating("w1", 4, "i1"), candidateId: "c1" },
      { ...rating("o1", 2, "i1"), candidateId: "c1" },
      // Secondo colloquio: w1 non ha votato, il 5 dell'owner non deve pesare.
      { ...rating("o1", 5, "i2"), candidateId: "c1" },
    ]);
    const { items } = await listCandidates(intervistatore, {});
    expect(items[0]).toMatchObject({ averageScore: 3, ratingCount: 2 });
  });
});

describe("createInterview", () => {
  it("il primo colloquio porta il candidato in selezione", async () => {
    await createInterview(intervistatore, "c1", { title: "Primo colloquio" });
    expect(candidateRepo.update).toHaveBeenCalledWith("c1", { status: CandidateStatus.in_progress }, "w1");
  });

  it("un candidato già scartato resta scartato", async () => {
    vi.mocked(candidateRepo.findById).mockResolvedValue(candidate({ status: CandidateStatus.rejected }));
    await createInterview(intervistatore, "c1", { title: "Richiamata" });
    expect(candidateRepo.update).not.toHaveBeenCalled();
  });

  it("chi conduce: solo utenti attivi, senza doppioni", async () => {
    await createInterview(intervistatore, "c1", { title: "Tecnico", interviewerIds: ["o1", "o1", "ex-collega"] });
    expect(vi.mocked(candidateRepo.createInterview).mock.calls[0][1].interviewerIds).toEqual(["o1"]);
  });

  it("con il calendario crea l'evento con chi conduce e lo collega al colloquio", async () => {
    vi.mocked(createEvent).mockResolvedValue({ id: "ev1" } as Awaited<ReturnType<typeof createEvent>>);
    await createInterview(intervistatore, "c1", {
      title: "Primo colloquio",
      scheduledAt: "2026-10-20T09:00:00.000Z",
      durationMinutes: "45",
      interviewerIds: ["o1"],
      addToCalendar: true,
    });
    expect(createEvent).toHaveBeenCalledWith(intervistatore, expect.objectContaining({
      title: "Primo colloquio: Giulia Bianchi",
      startAt: new Date("2026-10-20T09:00:00.000Z"),
      endAt: new Date("2026-10-20T09:45:00.000Z"),
      participantIds: ["o1"],
    }));
    expect(vi.mocked(candidateRepo.createInterview).mock.calls[0][1].calendarEventId).toBe("ev1");
  });

  it.each([
    ["senza data", { title: "Primo" }, intervistatore, ConflictError],
    [
      "senza permesso sul calendario",
      { title: "Primo", scheduledAt: "2026-10-20T09:00:00.000Z" },
      { ...intervistatore, moduleAccess: { candidates: "write" as const, calendar: "read" as const } },
      PermissionDeniedError,
    ],
  ])("calendario %s: niente colloquio a metà", async (_, input, actor, errore) => {
    await expect(createInterview(actor, "c1", { ...input, addToCalendar: true })).rejects.toBeInstanceOf(errore);
    expect(candidateRepo.createInterview).not.toHaveBeenCalled();
  });
});

describe("updateInterview: intervistatori usciti", () => {
  beforeEach(() => {
    vi.mocked(candidateRepo.findInterviewById).mockResolvedValue(interview({ interviewerIds: ["o1", "ex-collega"] }));
  });

  it("chi era gia' nel colloquio resta anche se non e' piu' attivo", async () => {
    await updateInterview(intervistatore, "i1", { title: "Nuovo titolo", interviewerIds: ["o1", "ex-collega"] });
    expect(vi.mocked(candidateRepo.updateInterview).mock.calls[0][1].interviewerIds).toEqual(["o1", "ex-collega"]);
  });

  it("un id nuovo non attivo e' rifiutato", async () => {
    vi.mocked(candidateRepo.findInterviewById).mockResolvedValue(interview({ interviewerIds: ["o1"] }));
    await updateInterview(intervistatore, "i1", { interviewerIds: ["o1", "ex-collega"] });
    expect(userRepo.filterActiveIds).toHaveBeenCalledWith(["ex-collega"]);
    expect(vi.mocked(candidateRepo.updateInterview).mock.calls[0][1].interviewerIds).toEqual(["o1"]);
  });

  it("ordine e doppioni: resta l'ordine dell'input, senza ripetizioni", async () => {
    await updateInterview(intervistatore, "i1", { interviewerIds: ["ex-collega", "o1", "ex-collega"] });
    expect(vi.mocked(candidateRepo.updateInterview).mock.calls[0][1].interviewerIds).toEqual(["ex-collega", "o1"]);
  });

  it("togliere un intervistatore uscito e' ammesso", async () => {
    await updateInterview(intervistatore, "i1", { interviewerIds: ["o1"] });
    expect(vi.mocked(candidateRepo.updateInterview).mock.calls[0][1].interviewerIds).toEqual(["o1"]);
  });
});

describe("rateInterview", () => {
  it("un colloquio annullato non si vota", async () => {
    vi.mocked(candidateRepo.findInterviewById).mockResolvedValue(interview({ status: InterviewStatus.cancelled }));
    await expect(rateInterview(intervistatore, "i1", { score: 4 })).rejects.toBeInstanceOf(ConflictError);
  });

  it("il voto è dell'utente che vota", async () => {
    await rateInterview(intervistatore, "i1", { score: "4", comment: "Preparata" });
    expect(candidateRepo.upsertRating).toHaveBeenCalledWith("i1", "w1", { score: 4, comment: "Preparata" });
  });

  it("un colloquio inesistente non si vota", async () => {
    vi.mocked(candidateRepo.findInterviewById).mockResolvedValue(null);
    await expect(rateInterview(intervistatore, "i9", { score: 4 })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("deleteCandidate", () => {
  it("soft delete e audit senza i dati personali", async () => {
    await deleteCandidate(owner, "c1");
    expect(candidateRepo.softDelete).toHaveBeenCalledWith("c1", "o1");
    const audit = vi.mocked(writeAuditLog).mock.calls[0][0];
    expect(audit).toMatchObject({ action: "candidate.deleted", entityType: "Candidate", entityId: "c1" });
    expect(JSON.stringify(audit.before)).not.toContain("giulia@example.com");
  });
});
