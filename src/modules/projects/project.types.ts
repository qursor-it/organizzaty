import type { z } from "zod";
import type { ProjectStatus } from "@/generated/prisma/client";
import type {
  createProjectSchema,
  listProjectsQuerySchema,
  updateProjectSchema,
} from "./project.schema";

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;

/** Progetto con i Decimal mappati a number. */
export interface ProjectData {
  id: string;
  clientId: string;
  clientName?: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  startDate: Date | null;
  endDate: Date | null;
  estimatedHours: number | null;
  actualHours: number;
  billedHours: number;
  budgetAmount: number | null;
  currency: string;
  quoteId: string | null;
  managerId: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface ProjectListItem {
  id: string;
  name: string;
  clientId: string;
  clientName?: string;
  budgetAmount: number | null;
  estimatedHours: number | null;
  actualHours: number;
  billedHours: number;
  status: ProjectStatus;
  startDate: Date | null;
  endDate: Date | null;
}

export interface PaginatedProjects {
  items: ProjectListItem[];
  total: number;
  page: number;
  pageSize: number;
}
