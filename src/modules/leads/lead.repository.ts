import {
  LeadStatus,
  type Prisma,
} from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import type {
  CreateLeadInput,
  LeadData,
  ListLeadsQuery,
  PaginatedLeads,
  UpdateLeadInput,
} from "./lead.types";

type LeadRow = Prisma.LeadGetPayload<true>;

function mapLead(row: LeadRow): LeadData {
  return {
    ...row,
    estimatedValue: row.estimatedValue ? row.estimatedValue.toNumber() : null,
  };
}

export async function create(
  data: Omit<CreateLeadInput, "name" | "contacts"> & { name: string },
  userId: string | null,
  db: DbClient = prisma,
): Promise<LeadData> {
  const row = await db.lead.create({
    data: { ...data, createdById: userId, updatedById: userId },
  });
  return mapLead(row);
}

export async function update(
  id: string,
  data: UpdateLeadInput,
  userId: string | null,
  expectedUpdatedAt?: Date,
): Promise<LeadData> {
  const claimed = await prisma.lead.updateMany({
    where: { id, ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}) },
    data: { ...data, updatedById: userId },
  });
  if (claimed.count === 0) {
    throw new ConflictError("Lead modificato da un altro utente: ricarica la pagina");
  }
  const row = await prisma.lead.findUniqueOrThrow({ where: { id } });
  return mapLead(row);
}

export async function softDelete(
  id: string,
  userId: string | null,
): Promise<LeadData> {
  const row = await prisma.lead.update({
    where: { id },
    data: { deletedAt: new Date(), updatedById: userId },
  });
  return mapLead(row);
}

/**
 * Marca il lead convertito solo se non lo è già (write guardata, pattern
 * claimPending): ritorna false se `convertedClientId` era già valorizzato,
 * così il chiamante può fare rollback della creazione del client invece di
 * lasciare un client orfano da una doppia conversione concorrente.
 */
export async function markConverted(
  id: string,
  clientId: string,
  userId: string | null,
  db: DbClient = prisma,
): Promise<boolean> {
  const result = await db.lead.updateMany({
    where: { id, convertedClientId: null, deletedAt: null },
    data: { convertedClientId: clientId, status: LeadStatus.won, updatedById: userId },
  });
  return result.count > 0;
}

export async function findById(id: string): Promise<LeadData | null> {
  const row = await prisma.lead.findFirst({ where: { id, deletedAt: null } });
  return row ? mapLead(row) : null;
}

/**
 * Lead ancora aperti (non cancellati né convertiti) per le tendine: id e nome
 * da mostrare, la ragione sociale o il referente se manca.
 */
export async function listOptions(): Promise<{ id: string; name: string }[]> {
  const rows = await prisma.lead.findMany({
    where: { deletedAt: null, convertedClientId: null },
    orderBy: { companyName: "asc" },
    select: { id: true, name: true, companyName: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.companyName || r.name }));
}

/** Nome da mostrare (ragione sociale o referente) di più lead, anche chiusi. */
export async function namesByIds(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.lead.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, companyName: true },
  });
  return new Map(rows.map((r) => [r.id, r.companyName || r.name]));
}

export async function list(query: ListLeadsQuery): Promise<PaginatedLeads> {
  const where: Prisma.LeadWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { companyName: { contains: query.search, mode: "insensitive" } },
      { email: { contains: query.search, mode: "insensitive" } },
    ];
  }

  const dir = query.dir ?? (query.sort ? "asc" : "desc");
  const orderBy: Prisma.LeadOrderByWithRelationInput =
    query.sort === "companyName"
      ? { companyName: dir }
      : query.sort === "estimatedValue"
        ? { estimatedValue: dir }
        : { createdAt: dir };

  const listSelect = {
    id: true, companyName: true, email: true,
    estimatedValue: true, status: true, convertedClientId: true,
    createdAt: true,
  } as const;

  const [rows, total] = await Promise.all([
    prisma.lead.findMany({
      where,
      orderBy,
      select: listSelect,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.lead.count({ where }),
  ]);

  return {
    items: rows.map((r) => ({
      ...r,
      estimatedValue: r.estimatedValue ? r.estimatedValue.toNumber() : null,
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
