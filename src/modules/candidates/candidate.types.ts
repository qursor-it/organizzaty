import type { z } from "zod";
import type { CandidateStatus, InterviewStatus } from "@/generated/prisma/client";
import type {
  createCandidateSchema,
  createInterviewSchema,
  listCandidatesQuerySchema,
  updateCandidateSchema,
  updateInterviewSchema,
} from "./candidate.schema";

export type CreateCandidateInput = z.infer<typeof createCandidateSchema>;
export type UpdateCandidateInput = z.infer<typeof updateCandidateSchema>;
export type ListCandidatesQuery = z.infer<typeof listCandidatesQuerySchema>;
export type CreateInterviewInput = Omit<z.infer<typeof createInterviewSchema>, "addToCalendar">;
export type UpdateInterviewInput = z.infer<typeof updateInterviewSchema>;

export interface CandidateData {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  position: string | null;
  source: string | null;
  profileUrl: string | null;
  status: CandidateStatus;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Voto grezzo, come sta nel DB: il service decide chi lo vede. */
export interface RatingRow {
  interviewId: string;
  userId: string;
  score: number;
  comment: string | null;
  updatedAt: Date;
}

export interface InterviewData {
  id: string;
  candidateId: string;
  title: string;
  scheduledAt: Date | null;
  durationMinutes: number | null;
  location: string | null;
  status: InterviewStatus;
  interviewerIds: string[];
  notes: string | null;
  calendarEventId: string | null;
  createdAt: Date;
}

export interface InterviewWithRatings extends InterviewData {
  ratings: RatingRow[];
}

/**
 * Colloquio come lo vede un utente: i voti degli altri ci sono solo se li può
 * vedere (vedi `ratingsVisibleTo`), altrimenti solo quanti sono.
 */
export interface InterviewView extends InterviewData {
  ratingCount: number;
  ratingsHidden: boolean;
  /** Media dei voti, null se nascosti o se nessuno ha votato. */
  averageScore: number | null;
  ratings: RatingRow[];
  myRating: RatingRow | null;
}

export interface CandidateListRow {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  position: string | null;
  status: CandidateStatus;
  createdAt: Date;
  interviewCount: number;
  /** Prossimo colloquio fissato nel futuro, se c'è. */
  nextInterviewAt: Date | null;
}

export interface CandidateListItem extends CandidateListRow {
  /** Media dei voti che l'utente può vedere; null se nessuno. */
  averageScore: number | null;
  ratingCount: number;
}

export interface PaginatedCandidates {
  items: CandidateListItem[];
  total: number;
  page: number;
  pageSize: number;
}
