import { type Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import {
  DIRECT_FILE_FILTER,
  MIME_GROUPS,
  ROOT_FOLDER_FILTER,
} from "./attachment.schema";
import type {
  AttachmentEntityType,
  AttachmentRecord,
  ClientStorageBucket,
  ListFilesQuery,
  PaginatedAttachments,
  StorageBucket,
} from "./attachment.types";

export async function create(data: {
  /** null su entrambi = caricamento diretto (organizzato in FileFolder). */
  entityType: string | null;
  entityId: string | null;
  fileName: string;
  storageBackend: string;
  storageKey: string;
  fileSize: number;
  mimeType: string;
  uploadedById: string | null;
  folderId?: string | null;
  clientId?: string | null;
}): Promise<AttachmentRecord> {
  return prisma.attachment.create({ data });
}

export async function findById(id: string): Promise<AttachmentRecord | null> {
  return prisma.attachment.findFirst({ where: { id, deletedAt: null } });
}

export async function listForEntity(
  entityType: AttachmentEntityType,
  entityId: string,
  limit?: number,
): Promise<AttachmentRecord[]> {
  return prisma.attachment.findMany({
    where: { entityType, entityId, deletedAt: null },
    orderBy: { createdAt: "desc" },
    ...(limit ? { take: limit } : {}),
  });
}

/** Totale degli allegati di un'entità, per i totali "veri" dei tool. */
export async function countForEntity(
  entityType: AttachmentEntityType,
  entityId: string,
): Promise<number> {
  return prisma.attachment.count({
    where: { entityType, entityId, deletedAt: null },
  });
}

/**
 * Righe attive di PIÙ entità dello stesso tipo, in una query sola. Gemella di
 * `listForEntity` per le LISTE: una pagina di condivisioni che mostra i file
 * di ogni riga, chiamando `listForEntity` per riga, farebbe una query per
 * riga. Stesso ordinamento della sorella singola.
 */
export async function listForEntities(
  entityType: AttachmentEntityType,
  entityIds: string[],
): Promise<AttachmentRecord[]> {
  if (entityIds.length === 0) return [];
  return prisma.attachment.findMany({
    where: { entityType, entityId: { in: entityIds }, deletedAt: null },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Righe attive per una lista di id, in una query sola. Serve a chi tiene gli
 * id degli allegati in un array sulla propria riga (FileShareSubmission
 * .attachmentIds) invece che con una FK: senza questa, una lista di invii
 * risolverebbe i file con una `findById` per file.
 */
export async function findByIds(ids: string[]): Promise<AttachmentRecord[]> {
  if (ids.length === 0) return [];
  return prisma.attachment.findMany({
    where: { id: { in: ids }, deletedAt: null },
  });
}

/**
 * Riassocia dei file a un'altra entità. I tre campi si spostano INSIEME —
 * `entityType`, `entityId` e il `clientId` denormalizzato — perché cambiarne
 * solo una parte lascerebbe il file elencato sotto la vecchia entità o fuori
 * dalla cartella del cliente giusto. Usata quando i file ricevuti da una
 * condivisione esterna vengono assegnati a un cliente.
 */
export async function setEntityForIds(
  ids: string[],
  data: {
    entityType: AttachmentEntityType;
    entityId: string;
    clientId: string | null;
  },
): Promise<number> {
  if (ids.length === 0) return 0;
  const { count } = await prisma.attachment.updateMany({
    where: { id: { in: ids }, deletedAt: null },
    data,
  });
  return count;
}

export async function softDelete(id: string): Promise<AttachmentRecord> {
  return prisma.attachment.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/** Sposta un caricamento diretto in un'altra cartella (null = radice). */
export async function moveToFolder(
  id: string,
  folderId: string | null,
): Promise<AttachmentRecord> {
  return prisma.attachment.update({ where: { id }, data: { folderId } });
}

/** Rinomina un file: cambia solo l'etichetta, la chiave sullo storage resta. */
export async function rename(
  id: string,
  fileName: string,
): Promise<AttachmentRecord> {
  return prisma.attachment.update({ where: { id }, data: { fileName } });
}

/**
 * Lista globale paginata della vista documentale. `visibility` è la clausola di
 * sicurezza già composta dal service (ambiti che l'attore può vedere: tipi di
 * entità consentiti, id di note/task visibili, cartelle raggiungibili) e viene
 * messa in AND con i filtri della query — mai sostituita da essi.
 *
 * Pattern `AND: filters[]` (come note.repository.list): visibilità e ricerca
 * sono entrambe espresse con `OR` e andrebbero in conflitto come chiavi dello
 * stesso oggetto.
 */
export async function listAll(
  visibility: Prisma.AttachmentWhereInput,
  query: ListFilesQuery,
): Promise<PaginatedAttachments> {
  const filters: Prisma.AttachmentWhereInput[] = [{ deletedAt: null }, visibility];
  if (query.q) {
    filters.push({ fileName: { contains: query.q, mode: "insensitive" } });
  }
  if (query.entityType) {
    filters.push(
      query.entityType === DIRECT_FILE_FILTER
        ? { entityType: null }
        : { entityType: query.entityType },
    );
  }
  if (query.clientId) filters.push({ clientId: query.clientId });
  if (query.folderId) {
    // "root" = radice dei caricamenti diretti: nessuna cartella E nessuna
    // entità (per un file legato a un'entità `folderId` non è significativo).
    filters.push(
      query.folderId === ROOT_FOLDER_FILTER
        ? { folderId: null, entityType: null }
        : { folderId: query.folderId },
    );
  }
  if (query.mimeGroup) {
    filters.push({ mimeType: { in: [...MIME_GROUPS[query.mimeGroup]] } });
  }
  if (query.uploadedById) filters.push({ uploadedById: query.uploadedById });

  const where: Prisma.AttachmentWhereInput = { AND: filters };
  const [items, total] = await Promise.all([
    prisma.attachment.findMany({
      where,
      orderBy: { [query.sort]: query.dir },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.attachment.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

/** Numero di clienti riportati nel riepilogo "spazio per cliente". */
const TOP_CLIENTS_LIMIT = 5;

export interface StorageSizes {
  total: StorageBucket;
  /** Un elemento per categoria; `entityType` null = caricamenti diretti. */
  byEntityType: { entityType: string | null; bytes: number; count: number }[];
  byClient: ClientStorageBucket[];
  quotePdf: StorageBucket;
}

/** Solo il totale in byte (allegati attivi + PDF preventivi), per il riquadro della sidebar. */
export async function sumTotalBytes(): Promise<number> {
  const [attachments, quotePdf] = await Promise.all([
    prisma.attachment.aggregate({ where: { deletedAt: null }, _sum: { fileSize: true } }),
    prisma.quotePdf.aggregate({ _sum: { fileSize: true } }),
  ]);
  return (attachments._sum.fileSize ?? 0) + (quotePdf._sum.fileSize ?? 0);
}

/**
 * Aggregazioni dello spazio occupato. Si calcolano su TUTTE le righe attive,
 * senza filtri di visibilità: i soli byte non rivelano contenuti e la pagina è
 * comunque gated dal permesso di lettura sugli allegati (vedi getStorageUsage).
 * I PDF generati dei preventivi stanno in una tabella a parte (QuotePdf) e non
 * hanno soft delete: vanno sommati separatamente.
 */
export async function sumSizes(): Promise<StorageSizes> {
  const [total, byEntityType, byClient, quotePdf] = await Promise.all([
    prisma.attachment.aggregate({
      where: { deletedAt: null },
      _sum: { fileSize: true },
      _count: { _all: true },
    }),
    prisma.attachment.groupBy({
      by: ["entityType"],
      where: { deletedAt: null },
      _sum: { fileSize: true },
      _count: { _all: true },
    }),
    prisma.attachment.groupBy({
      by: ["clientId"],
      where: { deletedAt: null, clientId: { not: null } },
      _sum: { fileSize: true },
      _count: { _all: true },
      orderBy: { _sum: { fileSize: "desc" } },
      take: TOP_CLIENTS_LIMIT,
    }),
    prisma.quotePdf.aggregate({ _sum: { fileSize: true }, _count: { _all: true } }),
  ]);

  return {
    total: {
      bytes: total._sum.fileSize ?? 0,
      count: total._count._all,
    },
    byEntityType: byEntityType.map((row) => ({
      entityType: row.entityType,
      bytes: row._sum.fileSize ?? 0,
      count: row._count._all,
    })),
    byClient: byClient.flatMap((row) =>
      row.clientId
        ? [{ clientId: row.clientId, bytes: row._sum.fileSize ?? 0, count: row._count._all }]
        : [],
    ),
    quotePdf: {
      bytes: quotePdf._sum.fileSize ?? 0,
      count: quotePdf._count._all,
    },
  };
}

/**
 * Conteggio dei file visibili raggruppati per cartella, per i contatori
 * dell'albero laterale. Solo caricamenti diretti (`entityType: null`): i file
 * di un'entità vivono nelle categorie virtuali, non nell'albero cartelle.
 * La radice usa la chiave `""` — mai un id reale (specchio di
 * note.repository.countByFolder).
 */
export async function countByFolder(
  visibility: Prisma.AttachmentWhereInput,
): Promise<Record<string, number>> {
  const rows = await prisma.attachment.groupBy({
    by: ["folderId"],
    where: { AND: [{ deletedAt: null, entityType: null }, visibility] },
    _count: { _all: true },
  });
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.folderId ?? ""] = row._count._all;
  }
  return counts;
}

/**
 * Conteggio dei file visibili raggruppati per cliente (sezione Clienti
 * dell'albero laterale). Stessa visibilità della lista globale.
 */
export async function countByClient(
  visibility: Prisma.AttachmentWhereInput,
): Promise<Record<string, number>> {
  const rows = await prisma.attachment.groupBy({
    by: ["clientId"],
    where: { AND: [{ deletedAt: null, clientId: { not: null } }, visibility] },
    _count: { _all: true },
  });
  const counts: Record<string, number> = {};
  for (const row of rows) {
    if (row.clientId) counts[row.clientId] = row._count._all;
  }
  return counts;
}

/**
 * Id distinti delle entità di un tipo che hanno almeno un allegato attivo.
 * Primo passo dei filtri per-item di `listAllFiles` (note e task hanno privacy
 * per riga, non esprimibile in SQL su una relazione polimorfica): si parte dai
 * soli id realmente presenti tra gli allegati, non da tutte le note/task.
 */
export async function listLinkedEntityIds(
  entityType: AttachmentEntityType,
): Promise<string[]> {
  const rows = await prisma.attachment.findMany({
    where: { entityType, entityId: { not: null }, deletedAt: null },
    select: { entityId: true },
    distinct: ["entityId"],
  });
  return rows.flatMap((r) => (r.entityId ? [r.entityId] : []));
}

/**
 * Risolve il cliente a cui appartiene un'entità, per organizzare gli allegati
 * in cartelle per cliente. Restituisce null per le entità non legate a un
 * cliente (es. lead non convertito), che verranno raggruppate per tipo.
 */
export async function resolveClientId(
  entityType: string,
  entityId: string,
): Promise<string | null> {
  switch (entityType) {
    case "client":
      return entityId;
    case "project": {
      const row = await prisma.project.findUnique({
        where: { id: entityId },
        select: { clientId: true },
      });
      return row?.clientId ?? null;
    }
    case "quote": {
      const row = await prisma.quote.findUnique({
        where: { id: entityId },
        select: { clientId: true },
      });
      return row?.clientId ?? null;
    }
    case "invoice": {
      const row = await prisma.invoice.findUnique({
        where: { id: entityId },
        select: { clientId: true },
      });
      return row?.clientId ?? null;
    }
    case "task": {
      const row = await prisma.task.findUnique({
        where: { id: entityId },
        select: { clientId: true, projectId: true },
      });
      if (!row) return null;
      if (row.clientId) return row.clientId;
      if (row.projectId) {
        const project = await prisma.project.findUnique({
          where: { id: row.projectId },
          select: { clientId: true },
        });
        return project?.clientId ?? null;
      }
      return null;
    }
    case "lead": {
      const row = await prisma.lead.findUnique({
        where: { id: entityId },
        select: { convertedClientId: true },
      });
      return row?.convertedClientId ?? null;
    }
    case "note": {
      const row = await prisma.note.findUnique({
        where: { id: entityId },
        select: { clientId: true },
      });
      return row?.clientId ?? null;
    }
    default:
      return null;
  }
}

/**
 * Visibilità di una nota per i controlli per-item degli allegati (vedi
 * canViewNote/canEditNote in note.permissions.ts). Null se la nota non esiste
 * o è nel cestino.
 */
export async function findNoteVisibility(
  noteId: string,
): Promise<{ authorId: string; isPublic: boolean; allowedViewerIds: string[] } | null> {
  return prisma.note.findFirst({
    where: { id: noteId, deletedAt: null },
    select: { authorId: true, isPublic: true, allowedViewerIds: true },
  });
}
