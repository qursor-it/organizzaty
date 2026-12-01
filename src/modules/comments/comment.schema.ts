import { z } from "zod";

export const commentEntityType = z.enum(["client", "project", "task", "candidate"]);

export const createCommentSchema = z.object({
  entityType: commentEntityType,
  entityId: z.string().min(1),
  // 10000 (non 5000): il corpo ora è HTML prodotto da CommentEditor (Tiptap +
  // Mention, Fase 3) — i tag di formattazione/mention (<span data-type=
  // "mention" data-id="..." data-label="...">) hanno overhead rispetto al
  // plain text equivalente, a parità di testo "utile" per l'utente.
  body: z.string().trim().min(1, "Commento vuoto").max(10000),
});

export const listCommentsSchema = z.object({
  entityType: commentEntityType,
  entityId: z.string().min(1),
  /** Massimo numero di commenti (assente = tutti, come la UI). */
  limit: z.coerce.number().int().positive().max(200).optional(),
  /** Ordine cronologico; default `asc` (come la UI, dal più vecchio). */
  order: z.enum(["asc", "desc"]).optional(),
});
