import { type Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type {
  FileShare,
  FileShareSubmission,
  FileShareType,
  ListSharesQuery,
  ListSubmissionsQuery,
} from "./file-share.types";

/**
 * Accesso ai dati delle condivisioni file esterne. Solo query Prisma: hashing
 * della password, generazione del token e permessi vivono nel service.
 */

// --- Condivisioni ---

/**
 * Una share è "attiva" quando il link funziona ancora: non revocata a mano e
 * non scaduta. La scadenza assente significa "senza termine". Espressa come
 * fabbrica perché il confronto è sul momento della query.
 */
function activeFilter(now: Date): Prisma.FileShareWhereInput {
  return {
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
}

/** Complemento esatto di `activeFilter`: revocata OPPURE scaduta. */
function inactiveFilter(now: Date): Prisma.FileShareWhereInput {
  return {
    OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: now } }],
  };
}

/**
 * Nella lista interessa quanti invii sono *arrivati*: le bozze (submission
 * aperte ma mai completate dall'esterno) e quelle cestinate non contano.
 */
const listSharesInclude = {
  _count: {
    select: { submissions: { where: { completedAt: { not: null }, deletedAt: null } } },
  },
} satisfies Prisma.FileShareInclude;

/** Riga della lista console: la share più il numero di invii ricevuti. */
export type FileShareListItem = Prisma.FileShareGetPayload<{
  include: typeof listSharesInclude;
}>;

export async function createShare(data: {
  type: FileShareType;
  title: string;
  description?: string | null;
  publicToken: string;
  passwordHash: string;
  clientId?: string | null;
  expiresAt?: Date | null;
  createdById?: string | null;
}): Promise<FileShare> {
  return prisma.fileShare.create({ data });
}

export async function findShareById(id: string): Promise<FileShare | null> {
  return prisma.fileShare.findFirst({ where: { id, deletedAt: null } });
}

/** Risoluzione del link pubblico /s/<token>. Non valuta revoca né scadenza. */
export async function findShareByToken(publicToken: string): Promise<FileShare | null> {
  return prisma.fileShare.findFirst({ where: { publicToken, deletedAt: null } });
}

/**
 * Lista paginata per tipo (Inviati / Richieste). Pattern `AND: filters[]` come
 * attachment.repository.listAll: il filtro `state` è già un `OR` e come chiave
 * dello stesso oggetto entrerebbe in conflitto con gli altri.
 */
export async function listShares(
  query: ListSharesQuery,
): Promise<{ items: FileShareListItem[]; total: number }> {
  const now = new Date();
  const filters: Prisma.FileShareWhereInput[] = [{ deletedAt: null, type: query.type }];
  if (query.q) filters.push({ title: { contains: query.q, mode: "insensitive" } });
  if (query.clientId) filters.push({ clientId: query.clientId });
  if (query.state === "active") filters.push(activeFilter(now));
  if (query.state === "inactive") filters.push(inactiveFilter(now));

  const where: Prisma.FileShareWhereInput = { AND: filters };
  const [items, total] = await Promise.all([
    prisma.fileShare.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: listSharesInclude,
    }),
    prisma.fileShare.count({ where }),
  ]);
  return { items, total };
}

/**
 * Modifica dei soli campi editabili. Prisma ignora le chiavi `undefined`
 * ("non toccare"), mentre un `null` esplicito azzera il campo — la stessa
 * semantica di `clearableString`/`clearableDateSchema` negli schema.
 */
export async function updateShare(
  id: string,
  data: {
    title?: string;
    description?: string | null;
    clientId?: string | null;
    expiresAt?: Date | null;
  },
): Promise<FileShare> {
  return prisma.fileShare.update({ where: { id }, data });
}

/**
 * Reimpostazione password. `passwordUpdatedAt` fa parte del cookie firmato di
 * sblocco: aggiornarlo qui invalida i cookie già emessi per questa share.
 */
export async function updateSharePassword(
  id: string,
  passwordHash: string,
): Promise<FileShare> {
  return prisma.fileShare.update({
    where: { id },
    data: { passwordHash, passwordUpdatedAt: new Date() },
  });
}

/** Revoca manuale del link; `null` la riattiva. */
export async function setShareRevoked(
  id: string,
  revokedAt: Date | null,
): Promise<FileShare> {
  return prisma.fileShare.update({ where: { id }, data: { revokedAt } });
}

export async function softDeleteShare(id: string): Promise<FileShare> {
  return prisma.fileShare.update({ where: { id }, data: { deletedAt: new Date() } });
}

/** Condivisioni ancora valide di un cliente (contatore della card cliente). */
export async function countActiveSharesByClient(clientId: string): Promise<number> {
  return prisma.fileShare.count({
    where: { AND: [{ deletedAt: null, clientId }, activeFilter(new Date())] },
  });
}

// --- Invii ricevuti ---

/** Dati della share mostrati accanto a ogni riga dell'inbox "Ricevuti". */
const submissionShareSelect = {
  id: true,
  title: true,
  type: true,
  clientId: true,
} satisfies Prisma.FileShareSelect;

const listSubmissionsInclude = {
  share: { select: submissionShareSelect },
} satisfies Prisma.FileShareSubmissionInclude;

/** Riga dell'inbox: l'invio più i dati essenziali della share di origine. */
export type FileShareSubmissionListItem = Prisma.FileShareSubmissionGetPayload<{
  include: typeof listSubmissionsInclude;
}>;

/** Invio con la share completa (serve al service per validare il link). */
export type FileShareSubmissionWithShare = Prisma.FileShareSubmissionGetPayload<{
  include: { share: true };
}>;

/**
 * Apre la bozza di invio: viene creata prima dell'upload dei file e resta
 * `completedAt: null` finché l'esterno non conferma.
 */
export async function createSubmission(data: {
  shareId: string;
  uploaderName: string;
  message?: string | null;
  clientId?: string | null;
}): Promise<FileShareSubmission> {
  return prisma.fileShareSubmission.create({ data });
}

export async function findSubmissionById(
  id: string,
): Promise<FileShareSubmissionWithShare | null> {
  return prisma.fileShareSubmission.findFirst({
    where: { id, deletedAt: null },
    include: { share: true },
  });
}

/**
 * Aggiunge un allegato all'invio. `push` lascia fare l'append a Postgres:
 * due upload concorrenti sulla stessa bozza non si sovrascrivono a vicenda,
 * come farebbe un read-modify-write dell'array.
 */
export async function pushSubmissionAttachmentId(
  id: string,
  attachmentId: string,
): Promise<FileShareSubmission> {
  return prisma.fileShareSubmission.update({
    where: { id },
    data: { attachmentIds: { push: attachmentId } },
  });
}

/** Conferma dell'invio: da qui compare nell'inbox e fa scattare la notifica. */
export async function completeSubmission(
  id: string,
  data: { clientId?: string | null },
): Promise<FileShareSubmission> {
  return prisma.fileShareSubmission.update({
    where: { id },
    data: { completedAt: new Date(), clientId: data.clientId },
  });
}

/**
 * Inbox "Ricevuti": solo invii completati e non cestinati — le bozze sono
 * lavoro a metà dell'esterno e non devono comparire da nessuna parte.
 */
export async function listSubmissions(
  query: ListSubmissionsQuery,
): Promise<{ items: FileShareSubmissionListItem[]; total: number }> {
  const where: Prisma.FileShareSubmissionWhereInput = {
    deletedAt: null,
    completedAt: { not: null },
  };
  if (query.status === "new") where.reviewedAt = null;
  if (query.status === "handled") where.reviewedAt = { not: null };
  if (query.clientId) where.clientId = query.clientId;
  if (query.shareId) where.shareId = query.shareId;

  const [items, total] = await Promise.all([
    prisma.fileShareSubmission.findMany({
      where,
      orderBy: { completedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: listSubmissionsInclude,
    }),
    prisma.fileShareSubmission.count({ where }),
  ]);
  return { items, total };
}

/** Presa in carico dell'invio; `reviewedAt: null` lo rimette tra i nuovi. */
export async function setSubmissionReviewed(
  id: string,
  data: { reviewedAt: Date | null; reviewedById: string | null },
): Promise<FileShareSubmission> {
  return prisma.fileShareSubmission.update({ where: { id }, data });
}

/** Assegna a un cliente un invio arrivato da una share generica. */
export async function assignSubmissionClient(
  id: string,
  clientId: string,
): Promise<FileShareSubmission> {
  return prisma.fileShareSubmission.update({ where: { id }, data: { clientId } });
}

export async function softDeleteSubmission(id: string): Promise<FileShareSubmission> {
  return prisma.fileShareSubmission.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/**
 * Pulizia delle bozze abbandonate (invii mai confermati): hard delete, non
 * soft delete — non sono dati dell'utente, sono carrelli lasciati a metà.
 * Il `findMany` precede il `deleteMany` per restituire al chiamante gli
 * `attachmentIds` delle righe rimosse: i file caricati vanno cancellati dallo
 * storage, e dopo la delete quell'informazione non esisterebbe più.
 * Nessun filtro su `deletedAt`: anche una bozza già cestinata è da buttare.
 */
export async function deleteDraftSubmissionsOlderThan(
  cutoff: Date,
): Promise<{ id: string; attachmentIds: string[] }[]> {
  const drafts = await prisma.fileShareSubmission.findMany({
    where: { completedAt: null, createdAt: { lt: cutoff } },
    select: { id: true, attachmentIds: true },
  });
  if (drafts.length === 0) return [];
  await prisma.fileShareSubmission.deleteMany({
    where: { id: { in: drafts.map((d) => d.id) } },
  });
  return drafts;
}
