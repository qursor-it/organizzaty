import { z } from "zod";
import { CandidateStatus, InterviewStatus } from "@/generated/prisma/client";
import { clearableDateSchema, clearableString, idSchema, optionalString, paginationSchema } from "@/lib/validation";

const optEmail = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().email("Email non valida").optional(),
);
const clearableEmail = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().email("Email non valida").nullable().optional(),
);
const optUrl = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().url("Link non valido").max(500).optional(),
);
const clearableUrl = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().url("Link non valido").max(500).nullable().optional(),
);
const clearableMinutes = z.preprocess(
  (v) => (v === "" || v === null ? null : v),
  z.coerce.number().int().min(5).max(600).nullable().optional(),
);

export const createCandidateSchema = z.object({
  firstName: z.string().trim().min(1, "Nome richiesto").max(120),
  lastName: optionalString(120),
  email: optEmail,
  phone: optionalString(60),
  position: optionalString(200),
  source: optionalString(120),
  profileUrl: optUrl,
  status: z.nativeEnum(CandidateStatus).default(CandidateStatus.new),
  notes: optionalString(5000),
});

/** In modifica i campi facoltativi si possono svuotare ("" → null). */
export const updateCandidateSchema = z.object({
  firstName: z.string().trim().min(1, "Nome richiesto").max(120).optional(),
  lastName: clearableString(120),
  email: clearableEmail,
  phone: clearableString(60),
  position: clearableString(200),
  source: clearableString(120),
  profileUrl: clearableUrl,
  status: z.nativeEnum(CandidateStatus).optional(),
  notes: clearableString(5000),
});

export const changeCandidateStatusSchema = z.object({
  status: z.nativeEnum(CandidateStatus),
});

export const listCandidatesQuerySchema = paginationSchema.extend({
  status: z.nativeEnum(CandidateStatus).optional(),
  search: optionalString(200),
  sort: z.enum(["name", "position", "createdAt"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});

const interviewerIdsSchema = z.array(idSchema).max(20).optional();

export const createInterviewSchema = z.object({
  title: z.string().trim().min(1, "Titolo richiesto").max(200),
  scheduledAt: clearableDateSchema,
  durationMinutes: clearableMinutes,
  location: optionalString(500),
  interviewerIds: interviewerIdsSchema,
  notes: optionalString(5000),
  /** Crea anche l'evento di calendario (serve la data). */
  addToCalendar: z.coerce.boolean().optional(),
});

export const updateInterviewSchema = z.object({
  title: z.string().trim().min(1, "Titolo richiesto").max(200).optional(),
  scheduledAt: clearableDateSchema,
  durationMinutes: clearableMinutes,
  location: clearableString(500),
  status: z.nativeEnum(InterviewStatus).optional(),
  interviewerIds: interviewerIdsSchema,
  notes: clearableString(5000),
});

export const rateInterviewSchema = z.object({
  score: z.coerce.number().int().min(1, "Voto da 1 a 5").max(5, "Voto da 1 a 5"),
  comment: clearableString(2000),
});
