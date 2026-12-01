import type { z } from "zod";
import type { Tag } from "@/generated/prisma/client";
import type {
  assignTagSchema,
  createTagSchema,
  tagEntityTypeSchema,
  updateTagSchema,
} from "./tag.schema";

export type TagEntityType = z.infer<typeof tagEntityTypeSchema>;
export type CreateTagInput = z.infer<typeof createTagSchema>;
export type UpdateTagInput = z.infer<typeof updateTagSchema>;
export type AssignTagInput = z.infer<typeof assignTagSchema>;

export type TagRecord = Tag;
