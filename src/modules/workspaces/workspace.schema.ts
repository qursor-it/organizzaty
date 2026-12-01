import { z } from "zod";

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(100),
  key: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]+$/, "Solo lettere e numeri")
      .max(6, "Max 6 caratteri")
      // "TASK-n" è la serie di riserva dei task senza prefisso (default DB).
      .refine((k) => k !== "TASK", "Prefisso riservato")
      .optional(),
  ),
  isPrivate: z
    .preprocess(
      (v) => v === "on" || v === true || v === "true",
      z.boolean(),
    )
    .optional()
    .default(false),
});

export const updateWorkspaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, "Nome richiesto").max(100),
  key: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]+$/, "Solo lettere e numeri")
      .max(6, "Max 6 caratteri")
      // "TASK-n" è la serie di riserva dei task senza prefisso (default DB).
      .refine((k) => k !== "TASK", "Prefisso riservato")
      .optional(),
  ),
});

export const deleteWorkspaceSchema = z.object({
  id: z.string().min(1),
});
