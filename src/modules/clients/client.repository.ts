import type { Prisma } from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import type {
  ClientListItem,
  ClientRecord,
  ClientWithContacts,
  ContactRecord,
  CreateClientInput,
  CreateContactInput,
  ListClientsQuery,
  PaginatedClients,
  UpdateClientInput,
  UpdateContactInput,
} from "./client.types";

export async function create(
  data: CreateClientInput,
  userId: string | null,
  db: DbClient = prisma,
): Promise<ClientRecord> {
  return db.client.create({
    data: { ...data, createdById: userId, updatedById: userId },
  });
}

export async function update(
  id: string,
  data: UpdateClientInput,
  userId: string | null,
  db: DbClient = prisma,
  expectedUpdatedAt?: Date,
): Promise<ClientRecord> {
  const claimed = await db.client.updateMany({
    where: { id, ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}) },
    data: { ...data, updatedById: userId },
  });
  if (claimed.count === 0) {
    throw new ConflictError("Cliente modificato da un altro utente: ricarica la pagina");
  }
  return db.client.findUniqueOrThrow({ where: { id } });
}

/**
 * Imposta (o azzera, con `null`) l'allegato usato come logo.
 *
 * Fuori da `update`: `logoAttachmentId` non è un campo del form anagrafica
 * (non compare in `updateClientSchema`) e la sua scrittura passa dai controlli
 * dedicati del service — l'allegato deve esistere, appartenere a questo
 * cliente ed essere un raster.
 */
export async function setLogoAttachment(
  id: string,
  attachmentId: string | null,
  userId: string | null,
): Promise<ClientRecord> {
  return prisma.client.update({
    where: { id },
    data: { logoAttachmentId: attachmentId, updatedById: userId },
  });
}

/**
 * Allegato usato come logo, se esiste ancora. `Client.logoAttachmentId` è una
 * FK libera (nessuna relation Prisma, vedi schema.prisma): il "join" è questo,
 * e filtra i soft delete da entrambi i lati — un cliente cestinato non ha
 * logo, e un file cestinato non deve ricomparire nell'intestazione di un
 * preventivo.
 */
export async function findLogoAttachment(
  clientId: string,
): Promise<{ id: string; mimeType: string } | null> {
  const client = await prisma.client.findFirst({
    where: { id: clientId, deletedAt: null },
    select: { logoAttachmentId: true },
  });
  if (!client?.logoAttachmentId) return null;
  return prisma.attachment.findFirst({
    where: { id: client.logoAttachmentId, deletedAt: null },
    select: { id: true, mimeType: true },
  });
}

export async function softDelete(
  id: string,
  userId: string | null,
): Promise<ClientRecord> {
  return prisma.client.update({
    where: { id },
    data: { deletedAt: new Date(), updatedById: userId },
  });
}

export async function findById(
  id: string,
): Promise<ClientWithContacts | null> {
  return prisma.client.findFirst({
    where: { id, deletedAt: null },
    include: {
      contacts: {
        where: { deletedAt: null },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      },
    },
  });
}

export async function exists(id: string): Promise<boolean> {
  const found = await prisma.client.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  return found !== null;
}

export async function list(query: ListClientsQuery): Promise<PaginatedClients> {
  const where: Prisma.ClientWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { primaryEmail: { contains: query.search, mode: "insensitive" } },
      { vatNumber: { contains: query.search, mode: "insensitive" } },
    ];
  }

  const dir = query.dir ?? "asc";

  const select = {
    id: true,
    name: true,
    primaryEmail: true,
    vatNumber: true,
    city: true,
    status: true,
  } as const;

  const [items, total] = await Promise.all([
    prisma.client.findMany({
      where,
      select,
      orderBy: { name: dir },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.client.count({ where }),
  ]);

  return { items: items as ClientListItem[], total, page: query.page, pageSize: query.pageSize };
}

/**
 * Lista clienti + ricavi in un solo round-trip DB parallelo.
 * Prima carica la lista paginata, poi in parallelo il count e i ricavi.
 */
export async function listWithRevenues(
  query: ListClientsQuery,
): Promise<PaginatedClients & { revenues: Record<string, number> }> {
  const where: Prisma.ClientWhereInput = { deletedAt: null };
  if (query.status) where.status = query.status;
  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { primaryEmail: { contains: query.search, mode: "insensitive" } },
      { vatNumber: { contains: query.search, mode: "insensitive" } },
    ];
  }

  const dir = query.dir ?? "asc";
  const select = {
    id: true,
    name: true,
    primaryEmail: true,
    vatNumber: true,
    city: true,
    status: true,
  } as const;

  const items = await prisma.client.findMany({
    where,
    select,
    orderBy: { name: dir },
    skip: (query.page - 1) * query.pageSize,
    take: query.pageSize,
  });

  const clientIds = items.map((c) => c.id);

  const [total, revenues] = await Promise.all([
    prisma.client.count({ where }),
    listReceivedByClient(clientIds),
  ]);

  return {
    items: items as ClientListItem[],
    total,
    page: query.page,
    pageSize: query.pageSize,
    revenues,
  };
}

/** Solo id+name per le dropdown: niente over-fetch delle colonne complete. */
export async function listOptions(): Promise<{ id: string; name: string }[]> {
  return prisma.client.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

/**
 * Nomi dei clienti per id, in una query sola: join applicativo per le liste
 * che mostrano il nome accanto a una riga con il solo `clientId` (FK libere).
 * Senza filtro `deletedAt`: se il cliente è stato cestinato la riga che lo
 * cita esiste ancora e mostrarne il nome è meglio che mostrarne l'id.
 */
export async function namesByIds(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.client.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * Id dei clienti attivi il cui nome contiene `search` (case-insensitive).
 * Primo passo delle ricerche che devono matchare per NOME cliente su tabelle
 * legate da FK libere (es. le note): lì `client: { name: ... }` non esiste come
 * clausola, quindi si risolvono prima gli id e poi si filtra `clientId IN (...)`.
 */
export async function idsByNameSearch(search: string): Promise<string[]> {
  const rows = await prisma.client.findMany({
    where: { deletedAt: null, name: { contains: search, mode: "insensitive" } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Totale pagamenti ricevuti (status=received) per una lista di clienti. */
export async function listReceivedByClient(
  clientIds: string[],
): Promise<Record<string, number>> {
  if (clientIds.length === 0) return {};
  const rows = await prisma.payment.groupBy({
    by: ["clientId"],
    where: {
      clientId: { in: clientIds },
      status: "received",
      deletedAt: null,
    },
    _sum: { amount: true },
  });
  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.clientId] = Number(row._sum.amount ?? 0);
  }
  return result;
}

// --- Contatti ---

export async function addContact(
  data: CreateContactInput,
): Promise<ContactRecord> {
  return prisma.clientContact.create({ data });
}

export async function findContact(id: string): Promise<ContactRecord | null> {
  return prisma.clientContact.findFirst({ where: { id, deletedAt: null } });
}

export async function updateContact(
  id: string,
  data: UpdateContactInput,
): Promise<ContactRecord> {
  return prisma.clientContact.update({ where: { id }, data });
}

export async function softDeleteContact(id: string): Promise<ContactRecord> {
  return prisma.clientContact.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/** Azzera isPrimary su tutti i contatti del cliente o del lead (un solo primario). */
export async function unsetPrimaryContacts(
  owner: { clientId?: string; leadId?: string },
): Promise<void> {
  await prisma.clientContact.updateMany({
    where: { ...owner, deletedAt: null, isPrimary: true },
    data: { isPrimary: false },
  });
}

export async function listContactsForLead(leadId: string): Promise<ContactRecord[]> {
  return prisma.clientContact.findMany({
    where: { leadId, deletedAt: null },
    orderBy: { createdAt: "asc" },
  });
}

/** Alla conversione lead -> cliente: sposta i contatti del lead sul cliente creato. */
export async function reassignContactsToClient(
  leadId: string,
  clientId: string,
  db: DbClient = prisma,
): Promise<void> {
  await db.clientContact.updateMany({
    where: { leadId, deletedAt: null },
    data: { leadId: null, clientId },
  });
}
