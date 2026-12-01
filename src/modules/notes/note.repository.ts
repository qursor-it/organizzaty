import { type Prisma } from "@/generated/prisma/client";
import { prisma, transaction, batch } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import type {
  CreateNoteInput,
  ListFolderNotesQuery,
  ListNotesQuery,
  NoteData,
  NoteKind,
  NoteSort,
  PaginatedNotes,
  UpdateNoteInput,
} from "./note.types";

/**
 * Sezione vista dalle funzioni di elenco/conteggio quando il chiamante non
 * dice nulla. Tutte le viste storiche (board, note recenti, picker, sezioni
 * cliente/progetto) sono note operative: il default tiene la Knowledge Base
 * fuori dai loro risultati senza toccarne i call site.
 *
 * Le funzioni PUNTUALI per id (findById, update, delete, restore, visibilità,
 * visibleIds) restano invece kind-agnostiche di proposito: una voce KB è una
 * nota a tutti gli effetti e si apre, modifica e condivide come tale.
 */
const DEFAULT_KIND: NoteKind = "NOTE";

/**
 * `orderBy` per ciascuno dei quattro ordinamenti della board Note. "manual"
 * riusa `sortOrder` (già mantenuto da `reorder`/`moveToFolder`, drag&drop);
 * gli altri tre sono colonne dirette, nessun calcolo aggiuntivo.
 */
const NOTE_ORDER_BY: Record<NoteSort, Prisma.NoteOrderByWithRelationInput> = {
  updated: { updatedAt: "desc" },
  created: { createdAt: "desc" },
  title: { title: "asc" },
  manual: { sortOrder: "asc" },
};

/**
 * Clausola di visibilità per-nota (privacy vera, nessun bypass admin/manage):
 * una nota è visibile se pubblica, oppure se l'attore ne è l'autore, oppure se è
 * tra gli `allowedViewerIds`. Combinata in AND con gli altri filtri della query.
 */
export function visibilityWhere(actorId: string): Prisma.NoteWhereInput {
  return {
    OR: [
      { isPublic: true },
      { authorId: actorId },
      { allowedViewerIds: { has: actorId } },
    ],
  };
}

export async function create(
  data: CreateNoteInput & { authorId: string },
): Promise<NoteData> {
  const { taskId, ...rest } = data;
  const note = await prisma.note.create({ data: rest });
  // Collegamento task in creazione (API/agente/import doc/command palette):
  // stessa colonna logica di prima, ora sulla tabella di join NoteTask.
  if (taskId) {
    await prisma.noteTask.create({ data: { noteId: note.id, taskId } });
  }
  return note;
}

/** Riga Attachment da ricreare sulla copia: file già copiato nello storage. */
export interface DuplicateAttachmentRow {
  /** Id dell'allegato della nota di origine (chiave della mappa vecchio → nuovo). */
  sourceId: string;
  fileName: string;
  storageBackend: string;
  storageKey: string;
  fileSize: number;
  mimeType: string;
  clientId: string | null;
}

/**
 * Crea la copia di una nota in UNA transazione: la nota, subito dopo
 * l'originale nell'ordinamento manuale della sua cartella, e le righe
 * Attachment dei file già copiati nello storage dal service.
 *
 * Tocca la tabella Attachment da qui, e non dal repository allegati, per la
 * sola atomicità: una copia senza i suoi allegati (o allegati orfani senza la
 * copia) non deve poter esistere. Gli id dei nuovi allegati nascono dentro la
 * transazione, quindi il contenuto — che li referenzia — si ricalcola con
 * `buildContent` solo dopo averli creati.
 */
export async function createDuplicate(args: {
  source: NoteData;
  data: Omit<Prisma.NoteUncheckedCreateInput, "sortOrder" | "folderId" | "clientId" | "kind">;
  attachments: DuplicateAttachmentRow[];
  uploadedById: string;
  buildContent: (idMap: Map<string, string>) => string;
}): Promise<NoteData> {
  const { source } = args;
  return transaction(async (tx) => {
    // Stessa popolazione mostrata dalla cartella (v. moveToFolder): si fa
    // spazio dopo l'originale spostando in avanti chi lo segue.
    await tx.note.updateMany({
      where: {
        deletedAt: null,
        folderId: source.folderId,
        clientId: source.clientId,
        kind: source.kind,
        sortOrder: { gt: source.sortOrder },
      },
      data: { sortOrder: { increment: 1 } },
    });
    const created = await tx.note.create({
      data: {
        ...args.data,
        kind: source.kind,
        folderId: source.folderId,
        clientId: source.clientId,
        sortOrder: source.sortOrder + 1,
      },
    });
    if (args.attachments.length === 0) return created;

    const idMap = new Map<string, string>();
    for (const { sourceId, ...file } of args.attachments) {
      const row = await tx.attachment.create({
        data: {
          ...file,
          entityType: "note",
          entityId: created.id,
          uploadedById: args.uploadedById,
        },
        select: { id: true },
      });
      idMap.set(sourceId, row.id);
    }
    return tx.note.update({
      where: { id: created.id },
      data: { content: args.buildContent(idMap) },
    });
  });
}

export async function update(id: string, data: UpdateNoteInput): Promise<NoteData> {
  return prisma.note.update({ where: { id }, data });
}

export async function softDelete(id: string): Promise<NoteData> {
  return prisma.note.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

export async function restore(id: string): Promise<NoteData> {
  return prisma.note.update({ where: { id }, data: { deletedAt: null } });
}

export async function setVisibility(
  id: string,
  data: { isPublic: boolean; allowedViewerIds: string[] },
): Promise<NoteData> {
  return prisma.note.update({ where: { id }, data });
}

/**
 * Svuota il cestino: hard delete delle note già soft-deleted. Giustificazione
 * (regola soft-delete): è l'operazione esplicita di svuotamento richiesta
 * dall'utente, il cestino È il soft delete. `authorId` limita ai propri.
 */
export async function purgeDeleted(scope: Prisma.NoteWhereInput): Promise<number> {
  const result = await prisma.note.deleteMany({
    where: { deletedAt: { not: null }, ...scope },
  });
  return result.count;
}

export async function findById(id: string): Promise<NoteData | null> {
  return prisma.note.findFirst({ where: { id, deletedAt: null } });
}

/**
 * Lookup per ID esterno (import idempotenti). Nessun filtro su deletedAt:
 * l'unique vale dentro l'azienda, il chiamante deve vedere anche le note cancellate
 * per decidere (skip, mai ricreare: un create cieco fallirebbe P2002).
 */
export async function findByExternalId(externalId: string): Promise<NoteData | null> {
  return prisma.note.findUnique({
    where: { organizationId_externalId: { organizationId: await currentOrganizationId(), externalId } },
  });
}

/** Riancora l'ID esterno di una nota (rekey del doc-import). */
export async function setExternalId(
  id: string,
  externalId: string | null,
): Promise<NoteData> {
  return prisma.note.update({ where: { id }, data: { externalId } });
}

export async function findDeletedById(id: string): Promise<NoteData | null> {
  return prisma.note.findFirst({ where: { id, deletedAt: { not: null } } });
}

export async function listDeleted(
  actorId: string,
  query: {
    page: number;
    pageSize: number;
  },
): Promise<PaginatedNotes> {
  const where: Prisma.NoteWhereInput = {
    deletedAt: { not: null },
    ...visibilityWhere(actorId),
  };
  const [items, total] = await Promise.all([
    prisma.note.findMany({
      where,
      orderBy: { deletedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.note.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function list(
  actorId: string,
  query: ListNotesQuery,
): Promise<PaginatedNotes> {
  // AND di clausole indipendenti (invece di un unico oggetto piatto): la
  // visibilità e la ricerca testuale sono entrambe espresse con `OR` e
  // andrebbero in conflitto se scritte come chiavi dello stesso oggetto.
  const filters: Prisma.NoteWhereInput[] = [
    { deletedAt: null, kind: query.kind ?? DEFAULT_KIND },
    visibilityWhere(actorId),
  ];
  if (query.clientId) filters.push({ clientId: query.clientId });
  if (query.leadId) filters.push({ leadId: query.leadId });
  if (query.projectId) filters.push({ projectId: query.projectId });
  if (query.taskId) filters.push({ noteTasks: { some: { taskId: query.taskId } } });
  if (query.quoteId) filters.push({ quoteId: query.quoteId });
  if (query.invoiceId) filters.push({ invoiceId: query.invoiceId });
  // `search` (picker "collega nota esistente") e `q` (barra di ricerca della
  // board Note) sono due punti di ingresso per la stessa ricerca testuale
  // (titolo + contenuto): un chiamante ne valorizza uno solo, ma la clausola
  // è unica per non duplicare la logica. `q` vince se entrambi sono passati.
  const searchTerm = query.q ?? query.search;
  if (searchTerm) {
    filters.push({
      OR: [
        { title: { contains: searchTerm, mode: "insensitive" } },
        { content: { contains: searchTerm, mode: "insensitive" } },
      ],
    });
  }
  const where: Prisma.NoteWhereInput = { AND: filters };

  // "manual" con solo `sortOrder` è instabile qui: questa è la vista
  // AGGREGATA (più cartelle insieme, ognuna con il proprio 0..n-1), quindi le
  // parità di sortOrder tra cartelle diverse sono la norma, non l'eccezione —
  // stesso tie-break su `createdAt` già usato da `listInFolder`.
  const orderBy: Prisma.NoteOrderByWithRelationInput[] =
    query.sort === "manual"
      ? [{ sortOrder: "asc" }, { createdAt: "asc" }]
      : [NOTE_ORDER_BY[query.sort]];

  const [items, total] = await Promise.all([
    prisma.note.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.note.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

/**
 * Conteggio delle note visibili all'attore, raggruppate per `folderId` (per i
 * contatori dell'albero cartelle nella sidebar). Stessa visibilità di `list`;
 * `clientId: null` perché le note di un cliente vivono sotto la cartella
 * virtuale Clienti, non nell'albero cartelle reali (v. `listInFolder`). La
 * cartella "radice" (nessuna cartella) usa la chiave `""` — mai un id reale.
 */
export async function countByFolder(
  actorId: string,
  kind: NoteKind = DEFAULT_KIND,
): Promise<Record<string, number>> {
  const rows = await prisma.note.groupBy({
    by: ["folderId"],
    where: { deletedAt: null, clientId: null, kind, ...visibilityWhere(actorId) },
    _count: { _all: true },
  });
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.folderId ?? ""] = row._count._all;
  }
  return counts;
}

/**
 * Conteggio delle note visibili all'attore, raggruppate per `clientId` (per la
 * sezione Clienti dell'albero laterale). Stessa visibilità di `list`.
 *
 * `kind` è esplicito (non solo un default difensivo): i tab della scheda
 * cliente contano separatamente note operative e voci di Knowledge Base, che
 * sono due elenchi distinti e non vanno sommati in un unico badge.
 */
export async function countByClient(
  actorId: string,
  kind: NoteKind = DEFAULT_KIND,
): Promise<Record<string, number>> {
  const rows = await prisma.note.groupBy({
    by: ["clientId"],
    where: { deletedAt: null, clientId: { not: null }, kind, ...visibilityWhere(actorId) },
    _count: { _all: true },
  });
  const counts: Record<string, number> = {};
  for (const row of rows) {
    if (row.clientId) counts[row.clientId] = row._count._all;
  }
  return counts;
}

/**
 * Sottoinsieme degli id passati che corrispondono a note VISIBILI all'attore
 * (ignora `deletedAt`: serve alla timeline, dove un evento può riferire una nota
 * poi archiviata ma che l'attore avrebbe comunque potuto vedere). Filtra solo per
 * visibilità, così gli eventi di note non visibili (private altrui) non trapelano.
 */
export async function visibleIds(
  actorId: string,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.note.findMany({
    where: { id: { in: ids }, ...visibilityWhere(actorId) },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * Id delle note (attive E visibili all'attore) tra quelli passati — per validare
 * drag&drop: non si riordinano note che non si possono vedere.
 *
 * Il filtro `kind` (default NOTE) fa parte della validazione: `reorder` scrive
 * `folderId` su ogni id passato, e una nota sta solo in una cartella della
 * propria sezione — una nota dell'altra board viene scartata come "non
 * esistente", così il riordino la rifiuta invece di romperne l'invariante.
 */
export async function existingIds(
  actorId: string,
  ids: string[],
  kind: NoteKind = DEFAULT_KIND,
): Promise<Set<string>> {
  const rows = await prisma.note.findMany({
    where: { id: { in: ids }, deletedAt: null, kind, ...visibilityWhere(actorId) },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * Note dirette di una cartella reale (board Drive-style), un livello alla
 * volta: `folderId` null = primo livello. Le note legate a un cliente non
 * ci finiscono mai (vivono sotto la cartella virtuale Clienti, vedi
 * `list({ clientId })`): folderId e clientId sono mutuamente esclusivi.
 *
 * `query.sort` sceglie l'ordinamento (stessa mappa di `list`, "manual" con lo
 * stesso tie-break su `createdAt` di prima); `query.q`, se presente, filtra
 * per titolo/contenuto case-insensitive — stessa ricerca della board, ma
 * ristretta al contenuto di QUESTA cartella (la ricerca "globale" passa da
 * `list`, usata dalla vista "Tutte le note").
 */
export async function listInFolder(
  actorId: string,
  folderId: string | null,
  query: ListFolderNotesQuery,
): Promise<NoteData[]> {
  const filters: Prisma.NoteWhereInput[] = [
    { deletedAt: null, folderId, clientId: null, kind: query.kind ?? DEFAULT_KIND },
    visibilityWhere(actorId),
  ];
  if (query.q) {
    filters.push({
      OR: [
        { title: { contains: query.q, mode: "insensitive" } },
        { content: { contains: query.q, mode: "insensitive" } },
      ],
    });
  }
  const orderBy: Prisma.NoteOrderByWithRelationInput[] =
    query.sort === "manual"
      ? [{ sortOrder: "asc" }, { createdAt: "asc" }]
      : [NOTE_ORDER_BY[query.sort]];
  return prisma.note.findMany({
    where: { AND: filters },
    orderBy,
  });
}

/**
 * Ricerca del picker "collega una nota a un task": stessa ricerca testuale
 * della board (titolo + contenuto), più il match per APPARTENENZA —
 * `clientIds`/`projectIds` sono gli id che il service ha già risolto dai nomi
 * cercati, perché `Note.clientId`/`projectId` sono FK libere e un
 * `client: { name: ... }` in questa where non esiste.
 *
 * Un elenco vuoto non aggiunge la sua clausola: `in: []` non matcherebbe mai
 * nulla, quindi sarebbe solo un ramo morto dell'OR.
 */
export async function searchForPicker(
  actorId: string,
  args: {
    q: string;
    clientIds: string[];
    projectIds: string[];
    take: number;
    kind?: NoteKind;
  },
): Promise<NoteData[]> {
  const matches: Prisma.NoteWhereInput[] = [
    { title: { contains: args.q, mode: "insensitive" } },
    { content: { contains: args.q, mode: "insensitive" } },
  ];
  if (args.clientIds.length > 0) matches.push({ clientId: { in: args.clientIds } });
  if (args.projectIds.length > 0) matches.push({ projectId: { in: args.projectIds } });

  return prisma.note.findMany({
    where: {
      AND: [
        { deletedAt: null, kind: args.kind ?? DEFAULT_KIND },
        visibilityWhere(actorId),
        { OR: matches },
      ],
    },
    orderBy: { updatedAt: "desc" },
    take: args.take,
  });
}

/**
 * Ricerca del picker `[[`: solo sul titolo, nel perimetro di visibilità
 * dell'attore, niente cestinate. `q` vuota = le note modificate più di
 * recente. Senza `kind` cerca sia nelle Note sia nella Knowledge Base.
 */
export async function searchTitles(
  actorId: string,
  args: { q: string; take: number; kind?: NoteKind },
): Promise<{ id: string; title: string | null; kind: NoteKind }[]> {
  return prisma.note.findMany({
    where: {
      AND: [
        { deletedAt: null },
        args.kind ? { kind: args.kind } : {},
        args.q ? { title: { contains: args.q, mode: "insensitive" } } : {},
        visibilityWhere(actorId),
      ],
    },
    orderBy: { updatedAt: "desc" },
    take: args.take,
    select: { id: true, title: true, kind: true },
  });
}

/**
 * Persiste il nuovo ordinamento (e l'eventuale nuova cartella) di un set di
 * note: `orderedIds` è l'ordine finale desiderato all'interno di `folderId`
 * (null = senza cartella). Ogni nota riceve `folderId`, `clientId: null` e
 * `sortOrder = indice`.
 */
export async function reorder(
  folderId: string | null,
  orderedIds: string[],
): Promise<void> {
  await batch(
    orderedIds.map((id, index) =>
      prisma.note.update({
        where: { id },
        data: { folderId, clientId: null, sortOrder: index },
      }),
    ),
  );
}

/** Sposta una nota in una cartella (drag su una tile non ancora aperta): va in coda. */
export async function moveToFolder(
  id: string,
  folderId: string | null,
  kind: NoteKind = DEFAULT_KIND,
): Promise<void> {
  const agg = await prisma.note.aggregate({
    // Stessa popolazione della board della nota (sua sezione): la coda si
    // calcola sulle note che quella cartella mostra davvero.
    where: { deletedAt: null, folderId, clientId: null, kind },
    _max: { sortOrder: true },
  });
  await prisma.note.update({
    where: { id },
    data: { folderId, clientId: null, sortOrder: (agg._max.sortOrder ?? -1) + 1 },
  });
}

/** Sposta una nota sotto un cliente (drag su una tile cliente): esce dall'albero cartelle reali. */
export async function assignClient(id: string, clientId: string): Promise<void> {
  await prisma.note.update({ where: { id }, data: { clientId, folderId: null } });
}

/**
 * Assegna/riassegna il progetto di una nota. A differenza di cliente/cartella
 * (mutuamente esclusivi), il progetto non ha effetti collaterali su folderId/
 * clientId: una nota può avere insieme un progetto e un cliente/una cartella.
 */
export async function assignProject(id: string, projectId: string): Promise<void> {
  await prisma.note.update({ where: { id }, data: { projectId } });
}

/** Toglie il progetto da una nota (la nota resta, solo senza il riferimento). */
export async function unlinkProject(id: string): Promise<void> {
  await prisma.note.update({ where: { id }, data: { projectId: null } });
}

/** Collega una nota esistente a un task in più (una nota può averne più di uno). */
export async function addTask(noteId: string, taskId: string): Promise<void> {
  await prisma.noteTask.upsert({
    where: { noteId_taskId: { noteId, taskId } },
    update: {},
    create: { noteId, taskId },
  });
}

/** Scollega una nota da UN task (la nota resta, così come gli altri suoi collegamenti). */
export async function removeTask(noteId: string, taskId: string): Promise<void> {
  await prisma.noteTask.deleteMany({ where: { noteId, taskId } });
}

/** Id dei task collegati a una nota (per la sezione "Collegamenti" dell'editor). */
export async function listTaskIdsForNote(noteId: string): Promise<string[]> {
  const rows = await prisma.noteTask.findMany({
    where: { noteId },
    select: { taskId: true },
  });
  return rows.map((r) => r.taskId);
}
