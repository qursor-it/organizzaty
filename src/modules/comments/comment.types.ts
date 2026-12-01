import type { z } from "zod";
import type { createCommentSchema, listCommentsSchema } from "./comment.schema";

export type CommentEntityType = "client" | "project" | "task" | "candidate";

export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type ListCommentsInput = z.infer<typeof listCommentsSchema>;

export interface CommentData {
  id: string;
  entityType: string;
  entityId: string;
  authorId: string | null;
  authorName: string | null;
  body: string;
  createdAt: Date;
}
