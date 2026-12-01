import { NotFoundError, ValidationError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import * as clientRepo from "@/modules/clients/client.repository";
import * as quoteRepo from "@/modules/quotes/quote.repository";
import * as projectRepo from "./project.repository";
import { canManageProjects, canReadProjects } from "./project.permissions";
import {
  createProjectSchema,
  listProjectsQuerySchema,
  updateProjectSchema,
} from "./project.schema";
import type { PaginatedProjects, ProjectData } from "./project.types";

export async function listProjects(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedProjects> {
  requirePermission(canReadProjects(actor));
  return projectRepo.list(listProjectsQuerySchema.parse(query ?? {}));
}

/** Opzioni progetti (id+name+clientId) per le dropdown dei form. */
export async function listProjectOptions(
  actor: AuthUser,
): Promise<{ id: string; name: string; clientId: string }[]> {
  requirePermission(canReadProjects(actor));
  return projectRepo.listOptions();
}

export async function getProject(
  actor: AuthUser,
  id: string,
): Promise<ProjectData> {
  requirePermission(canReadProjects(actor));
  const project = await projectRepo.findById(id);
  if (!project) throw new NotFoundError("Progetto non trovato");
  return project;
}

export async function createProject(
  actor: AuthUser,
  input: unknown,
): Promise<ProjectData> {
  requirePermission(canManageProjects(actor), "Solo owner/admin");
  const data = createProjectSchema.parse(input);
  if (!(await clientRepo.exists(data.clientId))) {
    throw new NotFoundError("Cliente non trovato");
  }
  await assertQuoteOfClient(data.quoteId, data.clientId);
  return projectRepo.create(data, actor.id);
}

export async function updateProject(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<ProjectData> {
  requirePermission(canManageProjects(actor), "Solo owner/admin");
  const existing = await projectRepo.findById(id);
  if (!existing) throw new NotFoundError("Progetto non trovato");
  const data = updateProjectSchema.parse(input);
  const clientChanged = Boolean(data.clientId && data.clientId !== existing.clientId);
  if (clientChanged && !(await clientRepo.exists(data.clientId!))) {
    throw new NotFoundError("Cliente non trovato");
  }
  await assertQuoteOfClient(data.quoteId, data.clientId ?? existing.clientId);
  // Cambio cliente senza toccare il preventivo (il dialog «Modifica dati» non
  // lo ha): quello del vecchio cliente non è più un riferimento valido.
  if (clientChanged && data.quoteId === undefined && existing.quoteId) {
    const quote = await quoteRepo.findById(existing.quoteId);
    if (quote?.clientId !== data.clientId) data.quoteId = null;
  }
  return projectRepo.update(id, data, actor.id);
}

export async function archiveProject(
  actor: AuthUser,
  id: string,
): Promise<ProjectData> {
  requirePermission(canManageProjects(actor), "Solo owner/admin");
  const existing = await projectRepo.findById(id);
  if (!existing) throw new NotFoundError("Progetto non trovato");
  return projectRepo.softDelete(id, actor.id);
}

/** Il preventivo di riferimento di un progetto deve essere dello stesso cliente. */
async function assertQuoteOfClient(
  quoteId: string | null | undefined,
  clientId: string,
): Promise<void> {
  if (!quoteId) return;
  const quote = await quoteRepo.findById(quoteId);
  if (!quote) throw new NotFoundError("Preventivo non trovato");
  if (quote.clientId !== clientId) {
    throw new ValidationError("Il preventivo scelto è di un altro cliente");
  }
}

/**
 * Un documento collegato a un progetto (preventivo, fattura, spesa, evento)
 * deve riguardare lo stesso cliente del progetto. Nessun controllo permessi:
 * è un vincolo di coerenza che il service chiamante applica dopo i propri.
 */
export async function assertProjectOfClient(
  projectId: string | null | undefined,
  clientId: string | null | undefined,
): Promise<void> {
  if (!projectId) return;
  const project = await projectRepo.findById(projectId);
  if (!project) throw new NotFoundError("Progetto non trovato");
  if (clientId && project.clientId !== clientId) {
    throw new ValidationError("Il progetto selezionato non appartiene al cliente scelto");
  }
}
