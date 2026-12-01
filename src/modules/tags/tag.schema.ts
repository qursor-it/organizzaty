import { z } from "zod";

/** Entità taggabili in V1 (estendibile). */
export const TAG_ENTITY_TYPES = ["client", "lead", "project"] as const;
export const tagEntityTypeSchema = z.enum(TAG_ENTITY_TYPES);

const optColor = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(32).optional(),
);

export const createTagSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(60),
  color: optColor,
});

export const updateTagSchema = createTagSchema.partial();

export const assignTagSchema = z.object({
  entityType: tagEntityTypeSchema,
  entityId: z.string().min(1),
});
