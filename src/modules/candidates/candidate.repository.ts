import { InterviewStatus, type Prisma } from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import type {
  CandidateData,
  CandidateListRow,
  CreateCandidateInput,
  CreateInterviewInput,
  InterviewData,
  InterviewWithRatings,
  ListCandidatesQuery,
  RatingRow,
  UpdateCandidateInput,
  UpdateInterviewInput,
} from "./candidate.types";

const candidateSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  position: true,
  source: true,
  profileUrl: true,
  status: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.CandidateSelect;

const interviewSelect = {
  id: true,
  candidateId: true,
  title: true,
  scheduledAt: true,
  durationMinutes: true,
  location: true,
  status: true,
  interviewerIds: true,
  notes: true,
  calendarEventId: true,
  createdAt: true,
} as const satisfies Prisma.InterviewSelect;

const ratingSelect = {
  interviewId: true,
  userId: true,
  score: true,
  comment: true,
  updatedAt: true,
} as const satisfies Prisma.InterviewRatingSelect;

// --- Candidati ---

export async function create(
  data: CreateCandidateInput,
  userId: string | null,
  db: DbClient = prisma,
): Promise<CandidateData> {
  return db.candidate.create({
    data: { ...data, createdById: userId, updatedById: userId },
    select: candidateSelect,
  });
}

export async function update(
  id: string,
  data: UpdateCandidateInput,
  userId: string | null,
  db: DbClient = prisma,
): Promise<CandidateData> {
  return db.candidate.update({
    where: { id },
    data: { ...data, updatedById: userId },
    select: candidateSelect,
  });
}

export async function softDelete(id: string, userId: string | null): Promise<void> {
  await prisma.candidate.update({
    where: { id },
    data: { deletedAt: new Date(), updatedById: userId },
  });
}

export async function findById(id: string): Promise<CandidateData | null> {
  return prisma.candidate.findFirst({
    where: { id, deletedAt: null },
    select: candidateSelect,
  });
}

export async function list(
  query: ListCandidatesQuery,
  now: Date = new Date(),
): Promise<{ rows: CandidateListRow[]; total: number }> {
  const where: Prisma.CandidateWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.search) {
    where.OR = [
      { firstName: { contains: query.search, mode: "insensitive" } },
      { lastName: { contains: query.search, mode: "insensitive" } },
      { email: { contains: query.search, mode: "insensitive" } },
      { position: { contains: query.search, mode: "insensitive" } },
    ];
  }

  const dir = query.dir ?? (query.sort ? "asc" : "desc");
  const orderBy: Prisma.CandidateOrderByWithRelationInput[] =
    query.sort === "name"
      ? [{ firstName: dir }, { lastName: dir }]
      : query.sort === "position"
        ? [{ position: { sort: dir, nulls: "last" } }]
        : [{ createdAt: dir }];

  const [rows, total] = await Promise.all([
    prisma.candidate.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        position: true,
        status: true,
        createdAt: true,
        interviews: {
          where: { deletedAt: null },
          select: { scheduledAt: true, status: true },
        },
      },
    }),
    prisma.candidate.count({ where }),
  ]);

  return {
    rows: rows.map(({ interviews, ...r }) => {
      const upcoming = interviews
        .filter((i) => i.status === InterviewStatus.scheduled && i.scheduledAt && i.scheduledAt >= now)
        .map((i) => i.scheduledAt as Date)
        .sort((a, b) => a.getTime() - b.getTime());
      return { ...r, interviewCount: interviews.length, nextInterviewAt: upcoming[0] ?? null };
    }),
    total,
  };
}

/** Voti dei colloqui (non cancellati) dei candidati dati, per le medie dell'elenco. */
export async function listRatingsForCandidates(
  candidateIds: string[],
): Promise<(RatingRow & { candidateId: string })[]> {
  if (candidateIds.length === 0) return [];
  const rows = await prisma.interviewRating.findMany({
    where: { interview: { candidateId: { in: candidateIds }, deletedAt: null } },
    select: { ...ratingSelect, interview: { select: { candidateId: true } } },
  });
  return rows.map(({ interview, ...r }) => ({ ...r, candidateId: interview.candidateId }));
}

// --- Colloqui ---

export async function listInterviews(candidateId: string): Promise<InterviewWithRatings[]> {
  return prisma.interview.findMany({
    where: { candidateId, deletedAt: null },
    // In ordine di data, quelli ancora senza data in fondo.
    orderBy: [{ scheduledAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    select: { ...interviewSelect, ratings: { select: ratingSelect, orderBy: { createdAt: "asc" } } },
  });
}

export async function findInterviewById(id: string): Promise<InterviewData | null> {
  return prisma.interview.findFirst({
    where: { id, deletedAt: null, candidate: { deletedAt: null } },
    select: interviewSelect,
  });
}

export async function createInterview(
  candidateId: string,
  data: CreateInterviewInput & { calendarEventId?: string | null },
  userId: string | null,
  db: DbClient = prisma,
): Promise<InterviewData> {
  return db.interview.create({
    data: { ...data, candidateId, createdById: userId, updatedById: userId },
    select: interviewSelect,
  });
}

export async function updateInterview(
  id: string,
  data: UpdateInterviewInput & { calendarEventId?: string | null },
  userId: string | null,
): Promise<InterviewData> {
  return prisma.interview.update({
    where: { id },
    data: { ...data, updatedById: userId },
    select: interviewSelect,
  });
}

export async function softDeleteInterview(id: string, userId: string | null): Promise<void> {
  await prisma.interview.update({
    where: { id },
    data: { deletedAt: new Date(), updatedById: userId },
  });
}

// --- Voti ---

/** Un voto per utente e colloquio: il secondo sostituisce il primo. */
export async function upsertRating(
  interviewId: string,
  userId: string,
  data: { score: number; comment?: string | null },
): Promise<RatingRow> {
  return prisma.interviewRating.upsert({
    where: { interviewId_userId: { interviewId, userId } },
    create: { interviewId, userId, score: data.score, comment: data.comment ?? null },
    update: { score: data.score, ...(data.comment !== undefined ? { comment: data.comment } : {}) },
    select: ratingSelect,
  });
}
