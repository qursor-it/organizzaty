import { ProjectStatus, type Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type {
  CreateProjectInput,
  ListProjectsQuery,
  PaginatedProjects,
  ProjectData,
  UpdateProjectInput,
} from "./project.types";

type ProjectRow = Prisma.ProjectGetPayload<{
  include: { client: { select: { name: true } } };
}>;

function mapProject(row: ProjectRow): ProjectData {
  return {
    id: row.id,
    clientId: row.clientId,
    clientName: row.client?.name,
    name: row.name,
    description: row.description,
    status: row.status,
    startDate: row.startDate,
    endDate: row.endDate,
    estimatedHours: row.estimatedHours ? row.estimatedHours.toNumber() : null,
    actualHours: row.actualHours.toNumber(),
    billedHours: row.billedHours.toNumber(),
    budgetAmount: row.budgetAmount ? row.budgetAmount.toNumber() : null,
    currency: row.currency,
    quoteId: row.quoteId,
    managerId: row.managerId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

const withClient = { client: { select: { name: true } } } as const;

export async function create(
  data: CreateProjectInput,
  userId: string | null,
): Promise<ProjectData> {
  const row = await prisma.project.create({
    data: { ...data, createdById: userId, updatedById: userId },
    include: withClient,
  });
  return mapProject(row);
}

export async function update(
  id: string,
  data: UpdateProjectInput,
  userId: string | null,
): Promise<ProjectData> {
  const row = await prisma.project.update({
    where: { id },
    data: { ...data, updatedById: userId },
    include: withClient,
  });
  return mapProject(row);
}

export async function softDelete(
  id: string,
  userId: string | null,
): Promise<ProjectData> {
  const row = await prisma.project.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      status: ProjectStatus.archived,
      updatedById: userId,
    },
    include: withClient,
  });
  return mapProject(row);
}

export async function findById(id: string): Promise<ProjectData | null> {
  const row = await prisma.project.findFirst({
    where: { id, deletedAt: null },
    include: withClient,
  });
  return row ? mapProject(row) : null;
}

export async function exists(id: string): Promise<boolean> {
  const found = await prisma.project.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  return found !== null;
}

/** Imposta il campo calcolato actualHours (chiamato dal modulo Task). */
export async function setActualHours(
  projectId: string,
  hours: number,
): Promise<void> {
  await prisma.project.update({
    where: { id: projectId },
    data: { actualHours: hours },
  });
}

/**
 * Chiave di ordinamento primaria per ogni `sort` ammesso dallo schema.
 * `status` è una enum Postgres: ordina per ordine di dichiarazione
 * (draft → active → paused → completed → cancelled → archived), cioè il ciclo
 * di vita del progetto. È l'ordine che ha senso leggere in tabella, mentre
 * l'alfabetico sulle etichette italiane ("Annullato, Archiviato, Attivo…")
 * non direbbe nulla.
 */
const PRIMARY_ORDER_BY: Record<
  NonNullable<ListProjectsQuery["sort"]>,
  (dir: Prisma.SortOrder) => Prisma.ProjectOrderByWithRelationInput
> = {
  name: (dir) => ({ name: dir }),
  client: (dir) => ({ client: { name: dir } }),
  status: (dir) => ({ status: dir }),
};

function buildOrderBy(
  query: ListProjectsQuery,
): Prisma.ProjectOrderByWithRelationInput[] {
  const dir = query.dir ?? (query.sort ? "asc" : "desc");
  // Ordinamento di default *e* criterio di spareggio: senza, le righe a parità
  // di stato (o di cliente) tornerebbero in un ordine che Postgres non
  // garantisce stabile, e la paginazione potrebbe ripetere o saltare righe
  // passando da una pagina all'altra. L'id chiude l'ordine totale per i casi
  // in cui nemmeno createdAt distingue (record importati con la data di
  // origine).
  const fallback: Prisma.ProjectOrderByWithRelationInput[] = [
    { createdAt: query.sort ? "desc" : dir },
    { id: "asc" },
  ];
  return query.sort
    ? [PRIMARY_ORDER_BY[query.sort](dir), ...fallback]
    : fallback;
}

export async function list(
  query: ListProjectsQuery,
): Promise<PaginatedProjects> {
  const where: Prisma.ProjectWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.clientId) where.clientId = query.clientId;
  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { client: { name: { contains: query.search, mode: "insensitive" } } },
    ];
  }

  const listSelect = {
    id: true, name: true, clientId: true, status: true,
    budgetAmount: true, estimatedHours: true, actualHours: true, billedHours: true,
    startDate: true, endDate: true,
    client: { select: { name: true } },
  } as const;

  const [rows, total] = await Promise.all([
    prisma.project.findMany({
      where,
      select: listSelect,
      orderBy: buildOrderBy(query),
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.project.count({ where }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      name: r.name,
      clientId: r.clientId,
      clientName: r.client?.name,
      budgetAmount: r.budgetAmount ? r.budgetAmount.toNumber() : null,
      estimatedHours: r.estimatedHours ? r.estimatedHours.toNumber() : null,
      actualHours: r.actualHours.toNumber(),
      billedHours: r.billedHours.toNumber(),
      status: r.status,
      startDate: r.startDate,
      endDate: r.endDate,
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/**
 * Nomi dei progetti per id, in una query sola: join applicativo per le liste
 * che mostrano il nome accanto a una riga con il solo `projectId` (FK libera,
 * es. `Note.projectId`). Senza filtro `deletedAt`, come per i clienti: se il
 * progetto è stato cestinato la riga che lo cita esiste ancora e mostrarne il
 * nome è meglio che mostrarne l'id.
 */
export async function namesByIds(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.project.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * Id dei progetti attivi il cui nome contiene `search` (case-insensitive).
 * Gemello di `clientRepo.idsByNameSearch`: serve a chi deve cercare per NOME
 * progetto su tabelle legate da FK libere (le note), dove un
 * `project: { name: ... }` nella where non esiste.
 */
export async function idsByNameSearch(search: string): Promise<string[]> {
  const rows = await prisma.project.findMany({
    where: { deletedAt: null, name: { contains: search, mode: "insensitive" } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Opzioni progetti (id+name+clientId) per le dropdown dei form. */
export async function listOptions(): Promise<
  { id: string; name: string; clientId: string }[]
> {
  return prisma.project.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, clientId: true },
  });
}
