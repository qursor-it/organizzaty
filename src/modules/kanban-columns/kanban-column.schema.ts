import { z } from "zod";
import { TaskStatus } from "@/generated/prisma/client";

export const createColumnSchema = z.object({
  workspaceId: z.string().min(1),
  name: z.string().trim().min(1, "Nome richiesto").max(60),
});

export const renameColumnSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, "Nome richiesto").max(60),
});

export const reorderColumnsSchema = z.object({
  workspaceId: z.string().min(1),
  orderedIds: z.array(z.string().min(1)).max(50),
});

export const deleteColumnSchema = z.object({
  id: z.string().min(1),
});

export const setColumnCompletionSchema = z.object({
  id: z.string().min(1),
  isCompletion: z.boolean(),
});

/** Ripristino di una colonna eliminata (undo), coi task da riassegnarle. */
export const restoreColumnSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  taskIds: z.array(z.string().min(1)).max(500),
  status: z.nativeEnum(TaskStatus),
});
