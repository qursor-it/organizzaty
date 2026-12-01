import { CandidateStatus, InterviewStatus } from "@/generated/prisma/client";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import { canManageCalendar } from "@/modules/calendar/calendar.permissions";
import { createEvent } from "@/modules/calendar/calendar.service";
import * as userRepo from "@/modules/users/user.repository";
import * as candidateRepo from "./candidate.repository";
import {
  canManageCandidates,
  canReadCandidates,
  canWriteCandidates,
  ratingsVisibleTo,
} from "./candidate.permissions";
import {
  changeCandidateStatusSchema,
  createCandidateSchema,
  createInterviewSchema,
  listCandidatesQuerySchema,
  rateInterviewSchema,
  updateCandidateSchema,
  updateInterviewSchema,
} from "./candidate.schema";
import type {
  CandidateData,
  InterviewData,
  InterviewView,
  InterviewWithRatings,
  PaginatedCandidates,
  RatingRow,
} from "./candidate.types";

/** Durata dell'evento di calendario quando il colloquio non la dice. */
const DEFAULT_INTERVIEW_MINUTES = 60;

export function candidateFullName(c: Pick<CandidateData, "firstName" | "lastName">): string {
  return [c.firstName, c.lastName].filter(Boolean).join(" ");
}

function average(scores: number[]): number | null {
  if (scores.length === 0) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
}

/** Il colloquio come lo vede `actor`: voti degli altri solo se ha già votato (o non vota). */
export function toInterviewView(actor: AuthUser, interview: InterviewWithRatings): InterviewView {
  const visible = ratingsVisibleTo(actor, interview.ratings);
  const myRating = interview.ratings.find((r) => r.userId === actor.id) ?? null;
  return {
    ...interview,
    ratingCount: interview.ratings.length,
    ratingsHidden: !visible,
    averageScore: visible ? average(interview.ratings.map((r) => r.score)) : null,
    ratings: visible ? interview.ratings : [],
    myRating,
  };
}

async function requireCandidate(id: string): Promise<CandidateData> {
  const candidate = await candidateRepo.findById(id);
  if (!candidate) throw new NotFoundError("Candidato non trovato");
  return candidate;
}

async function requireInterview(id: string): Promise<InterviewData> {
  const interview = await candidateRepo.findInterviewById(id);
  if (!interview) throw new NotFoundError("Colloquio non trovato");
  return interview;
}

/**
 * Chi conduce il colloquio: gli id nuovi devono essere utenti attivi dell'azienda; quelli gia' presenti
 * (`current`) restano anche se l'utente e' uscito o disattivato, per non perdere lo storico e il legame con le valutazioni.
 */
async function cleanInterviewerIds(
  ids: string[] | undefined,
  current: string[] = [],
): Promise<string[] | undefined> {
  if (ids === undefined) return undefined;
  const unique = [...new Set(ids)];
  const kept = new Set(current);
  const active = new Set(await userRepo.filterActiveIds(unique.filter((id) => !kept.has(id))));
  return unique.filter((id) => kept.has(id) || active.has(id));
}

// --- Candidati ---

export async function listCandidates(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedCandidates> {
  requirePermission(canReadCandidates(actor));
  const q = listCandidatesQuerySchema.parse(query ?? {});
  const { rows, total } = await candidateRepo.list(q);
  const ratings = await candidateRepo.listRatingsForCandidates(rows.map((r) => r.id));

  // Media sui soli colloqui di cui l'utente può vedere i voti: l'elenco non
  // deve svelare quello che la scheda nasconde.
  const byInterview = new Map<string, (RatingRow & { candidateId: string })[]>();
  for (const r of ratings) byInterview.set(r.interviewId, [...(byInterview.get(r.interviewId) ?? []), r]);
  const visibleScores = new Map<string, number[]>();
  for (const group of byInterview.values()) {
    if (!ratingsVisibleTo(actor, group)) continue;
    const candidateId = group[0].candidateId;
    visibleScores.set(candidateId, [...(visibleScores.get(candidateId) ?? []), ...group.map((r) => r.score)]);
  }

  return {
    items: rows.map((r) => {
      const scores = visibleScores.get(r.id) ?? [];
      return { ...r, averageScore: average(scores), ratingCount: scores.length };
    }),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export async function getCandidate(actor: AuthUser, id: string): Promise<CandidateData> {
  requirePermission(canReadCandidates(actor));
  return requireCandidate(id);
}

export async function createCandidate(actor: AuthUser, input: unknown): Promise<CandidateData> {
  requirePermission(canWriteCandidates(actor));
  const data = createCandidateSchema.parse(input);
  return candidateRepo.create(data, actor.id);
}

export async function updateCandidate(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<CandidateData> {
  requirePermission(canWriteCandidates(actor));
  await requireCandidate(id);
  const data = updateCandidateSchema.parse(input);
  return candidateRepo.update(id, data, actor.id);
}

export async function changeCandidateStatus(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<CandidateData> {
  requirePermission(canWriteCandidates(actor));
  await requireCandidate(id);
  const { status } = changeCandidateStatusSchema.parse(input);
  return candidateRepo.update(id, { status }, actor.id);
}

export async function deleteCandidate(actor: AuthUser, id: string): Promise<void> {
  requirePermission(canManageCandidates(actor));
  const existing = await requireCandidate(id);
  await candidateRepo.softDelete(id, actor.id);
  // Nell'audit solo chi era, non i suoi dati: sono dati personali di terzi.
  await writeAuditLog({
    ...auditActor(actor),
    action: "candidate.deleted",
    entityType: "Candidate",
    entityId: id,
    before: { name: candidateFullName(existing), position: existing.position, status: existing.status },
  });
}

// --- Colloqui ---

export async function listInterviews(actor: AuthUser, candidateId: string): Promise<InterviewView[]> {
  requirePermission(canReadCandidates(actor));
  await requireCandidate(candidateId);
  const interviews = await candidateRepo.listInterviews(candidateId);
  return interviews.map((i) => toInterviewView(actor, i));
}

/**
 * Nuovo colloquio. Il primo porta il candidato "in selezione" se era ancora da
 * contattare. Con `addToCalendar` crea anche l'evento, con chi conduce come
 * partecipanti: il permesso sul calendario si controlla prima, così non resta
 * un colloquio a metà.
 */
export async function createInterview(
  actor: AuthUser,
  candidateId: string,
  input: unknown,
): Promise<InterviewData> {
  requirePermission(canWriteCandidates(actor));
  const candidate = await requireCandidate(candidateId);
  const { addToCalendar, ...data } = createInterviewSchema.parse(input);
  const interviewerIds = (await cleanInterviewerIds(data.interviewerIds)) ?? [];

  let calendarEventId: string | null = null;
  if (addToCalendar) {
    if (!data.scheduledAt) throw new ConflictError("Per aggiungerlo al calendario serve la data del colloquio");
    requirePermission(canManageCalendar(actor), "Non puoi creare eventi in calendario");
    const minutes = data.durationMinutes ?? DEFAULT_INTERVIEW_MINUTES;
    const event = await createEvent(actor, {
      title: `${data.title}: ${candidateFullName(candidate)}`,
      description: data.location,
      startAt: data.scheduledAt,
      endAt: new Date(data.scheduledAt.getTime() + minutes * 60_000),
      participantIds: interviewerIds,
    });
    calendarEventId = event.id;
  }

  const created = await candidateRepo.createInterview(
    candidateId,
    { ...data, interviewerIds, calendarEventId },
    actor.id,
  );

  if (candidate.status === CandidateStatus.new) {
    await candidateRepo.update(candidateId, { status: CandidateStatus.in_progress }, actor.id);
  }
  return created;
}

export async function updateInterview(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<InterviewData> {
  requirePermission(canWriteCandidates(actor));
  const existing = await requireInterview(id);
  const data = updateInterviewSchema.parse(input);
  const interviewerIds = await cleanInterviewerIds(data.interviewerIds, existing.interviewerIds);
  return candidateRepo.updateInterview(id, { ...data, interviewerIds }, actor.id);
}

export async function deleteInterview(actor: AuthUser, id: string): Promise<void> {
  requirePermission(canManageCandidates(actor));
  const existing = await requireInterview(id);
  await candidateRepo.softDeleteInterview(id, actor.id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "interview.deleted",
    entityType: "Interview",
    entityId: id,
    before: { candidateId: existing.candidateId, title: existing.title, status: existing.status },
  });
}

/** Il voto dell'utente sul colloquio: uno solo, il secondo corregge il primo. */
export async function rateInterview(
  actor: AuthUser,
  interviewId: string,
  input: unknown,
): Promise<RatingRow> {
  requirePermission(canWriteCandidates(actor));
  const interview = await requireInterview(interviewId);
  if (interview.status === InterviewStatus.cancelled) {
    throw new ConflictError("Il colloquio è annullato: non si può votare");
  }
  const data = rateInterviewSchema.parse(input);
  return candidateRepo.upsertRating(interviewId, actor.id, data);
}
