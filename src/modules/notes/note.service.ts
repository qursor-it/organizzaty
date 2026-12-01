import { appUrl } from "@/lib/app-url";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { extractMentionIds } from "@/lib/mentions";
import { currentOrganizationId } from "@/lib/organization-context";
import { hasModuleAccess, requirePermission, type AuthUser } from "@/lib/permissions";
import { isCanvasFileRef } from "@/lib/collab/canvas";
import { parseSheetContent, parseSheetContentStrict, serializeSheet } from "@/lib/sheet/sheet-model";
import { createStorageProvider, generateStorageKey } from "@/lib/storage";
import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import type { AttachmentRecord } from "@/modules/attachments/attachment.types";
import * as clientRepo from "@/modules/clients/client.repository";
import { canViewNoteFolder } from "@/modules/note-folders/note-folder.permissions";
import * as noteFolderRepo from "@/modules/note-folders/note-folder.repository";
import { notifyUsers } from "@/modules/notifications/notification.service";
import * as projectRepo from "@/modules/projects/project.repository";
import { canAccessTask } from "@/modules/tasks/task.permissions";
import * as taskRepo from "@/modules/tasks/task.repository";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import { assertStorageAvailable, invalidateStorageUsed } from "@/modules/subscriptions/subscription.storage";
import * as noteRepo from "./note.repository";
import type { DuplicateAttachmentRow } from "./note.repository";
import {
  canCreateNotes,
  canEditNote,
  canReadNotes,
  canSetNoteVisibility,
  canViewNote,
} from "./note.permissions";
import {
  assignNoteClientSchema,
  assignNoteProjectSchema,
  assignNoteTaskSchema,
  createNoteSchema,
  listDeletedNotesQuerySchema,
  listFolderNotesQuerySchema,
  listNotesQuerySchema,
  moveNoteToFolderSchema,
  reorderNotesSchema,
  searchNotesForLinkSchema,
  searchNotesForTaskPickerSchema,
  setNoteVisibilitySchema,
  unlinkNoteProjectSchema,
  unlinkNoteTaskSchema,
  updateNoteSchema,
} from "./note.schema";
import type { NoteData, NoteKind, NoteLinkOption, PaginatedNotes, TaskPickerNote } from "./note.types";

/**
 * Quante note propone al massimo il picker "collega una nota a un task": è una
 * lista da scorrere con l'occhio mentre si digita, non un elenco paginato.
 */
const TASK_PICKER_LIMIT = 8;

/** Quante note propone al massimo il picker `[[`. */
const NOTE_LINK_LIMIT = 8;

/**
 * Note da collegare con `[[` dentro un testo. Basta la lettura del modulo:
 * inserire un link non modifica la nota di destinazione. La visibilità la
 * applica il repository, quindi il picker non rivela note private altrui.
 */
export async function searchNotesForLink(
  actor: AuthUser,
  input: unknown,
): Promise<NoteLinkOption[]> {
  requirePermission(canReadNotes(actor));
  const { q, kind } = searchNotesForLinkSchema.parse(input);
  return noteRepo.searchTitles(actor.id, { q, kind, take: NOTE_LINK_LIMIT });
}

export async function listNotes(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedNotes> {
  requirePermission(canReadNotes(actor));
  return noteRepo.list(actor.id, listNotesQuerySchema.parse(query ?? {}));
}

/** Conteggi per la sidebar dell'albero: note visibili per cartella (radice = `""`). */
export async function getNoteCountsByFolder(
  actor: AuthUser,
  kind: NoteKind = "NOTE",
): Promise<Record<string, number>> {
  requirePermission(canReadNotes(actor));
  return noteRepo.countByFolder(actor.id, kind);
}

/**
 * Conteggi per la sidebar dell'albero: note visibili per cliente (sezione
 * Clienti). `kind` permette di contare separatamente note operative e voci di
 * Knowledge Base (i due tab della scheda cliente); default "NOTE".
 */
export async function getNoteCountsByClient(
  actor: AuthUser,
  kind: NoteKind = "NOTE",
): Promise<Record<string, number>> {
  requirePermission(canReadNotes(actor));
  return noteRepo.countByClient(actor.id, kind);
}

/** Note dirette di una cartella reale (board Drive-style), un livello alla volta. */
export async function listFolderNotes(
  actor: AuthUser,
  folderId: string | null,
  query: unknown = {},
): Promise<NoteData[]> {
  requirePermission(canReadNotes(actor));
  return noteRepo.listInFolder(actor.id, folderId, listFolderNotesQuerySchema.parse(query ?? {}));
}

/**
 * Cartella di destinazione di una nota: deve esistere, essere visibile
 * all'attore e appartenere alla stessa sezione della nota. `folderId` è una FK
 * libera, e i due alberi (board Note e Knowledge Base) vivono nella stessa
 * tabella: senza questo controllo una voce KB finirebbe nell'albero Note (o
 * viceversa) e sparirebbe dalla propria board.
 */
async function assertFolderForKind(
  actor: AuthUser,
  folderId: string,
  kind: NoteKind,
): Promise<void> {
  const folder = await noteFolderRepo.findById(folderId);
  if (!folder || !canViewNoteFolder(actor, folder)) {
    throw new NotFoundError("Cartella non trovata");
  }
  if (folder.kind !== kind) {
    throw new ValidationError("La cartella appartiene a un'altra sezione");
  }
}

/**
 * Applica il nuovo ordinamento/cartella di destinazione dopo un drag&drop
 * nella board. Aperta a qualsiasi utente attivo (come spostare una card
 * kanban): organizzare non è "modificare il contenuto" di note altrui.
 */
export async function reorderNotes(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canCreateNotes(actor));
  const data = reorderNotesSchema.parse(input);
  if (data.folderId) await assertFolderForKind(actor, data.folderId, data.kind);
  const validIds = await noteRepo.existingIds(actor.id, data.orderedIds, data.kind);
  if (!data.orderedIds.every((id) => validIds.has(id))) {
    throw new ValidationError("Una o più note non esistono più");
  }
  await noteRepo.reorder(data.folderId, data.orderedIds);
}

/** Sposta una nota su una cartella reale non ancora aperta (drag su una tile della board). */
export async function moveNoteToFolder(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canCreateNotes(actor));
  const data = moveNoteToFolderSchema.parse(input);
  const note = await noteRepo.findById(data.id);
  if (!note || !canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  // Stesso invariante della creazione: la cartella è della sezione della nota.
  if (data.folderId) await assertFolderForKind(actor, data.folderId, note.kind);
  await noteRepo.moveToFolder(data.id, data.folderId, note.kind);
}

/** Sposta una nota sotto la cartella virtuale di un cliente (drag su una tile cliente). */
export async function assignNoteClient(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canCreateNotes(actor));
  const data = assignNoteClientSchema.parse(input);
  const note = await noteRepo.findById(data.id);
  if (!note || !canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  if (!(await clientRepo.exists(data.clientId))) {
    throw new NotFoundError("Cliente non trovato");
  }
  await noteRepo.assignClient(data.id, data.clientId);
}

/** Assegna/riassegna il progetto di una nota (pannello Dettagli dell'editor nota). */
export async function assignNoteProject(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canCreateNotes(actor));
  const data = assignNoteProjectSchema.parse(input);
  const note = await noteRepo.findById(data.id);
  if (!note || !canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  if (!(await projectRepo.exists(data.projectId))) {
    throw new NotFoundError("Progetto non trovato");
  }
  await noteRepo.assignProject(data.id, data.projectId);
}

/** Toglie il progetto da una nota. */
export async function unlinkNoteProject(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canCreateNotes(actor));
  const data = unlinkNoteProjectSchema.parse(input);
  const note = await noteRepo.findById(data.id);
  if (!note || !canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  await noteRepo.unlinkProject(data.id);
}

/**
 * Ricerca del picker "collega una nota a un task". Rispetto a `listNotes`
 * ({ search }) allarga il match ai NOMI di cliente e progetto della nota e
 * restituisce quei nomi insieme al risultato.
 *
 * `Note.clientId`/`projectId` sono FK libere (nessuna relation Prisma): la
 * ricerca per nome non si può esprimere nella where delle note, quindi si fa
 * in due passi — prima gli id dei clienti/progetti che matchano, poi le note
 * con `clientId/projectId IN (...)`. Anche i nomi in uscita sono un join
 * applicativo, fatto in BLOCCO (una query per i clienti, una per i progetti)
 * e solo sugli id davvero presenti nei risultati: gli id risolti dalla ricerca
 * sono un insieme più largo (un cliente può matchare senza avere note).
 */
export async function searchNotesForTaskPicker(
  actor: AuthUser,
  input: unknown,
): Promise<TaskPickerNote[]> {
  requirePermission(canCreateNotes(actor));
  const { q } = searchNotesForTaskPickerSchema.parse(input);

  const [clientIds, projectIds] = await Promise.all([
    clientRepo.idsByNameSearch(q),
    projectRepo.idsByNameSearch(q),
  ]);
  const notes = await noteRepo.searchForPicker(actor.id, {
    q,
    clientIds,
    projectIds,
    take: TASK_PICKER_LIMIT,
    // Il picker collega note OPERATIVE a un task: la Knowledge Base è
    // documentazione del team, non lavoro da agganciare a una card.
    kind: "NOTE",
  });

  const [clientNames, projectNames] = await Promise.all([
    clientRepo.namesByIds([
      ...new Set(notes.flatMap((n) => (n.clientId ? [n.clientId] : []))),
    ]),
    projectRepo.namesByIds([
      ...new Set(notes.flatMap((n) => (n.projectId ? [n.projectId] : []))),
    ]),
  ]);

  return notes.map((n) => ({
    id: n.id,
    title: n.title,
    type: n.type,
    content: n.content,
    clientId: n.clientId,
    // `?? null` e non l'id come fallback: se il nome non si risolve (riga
    // sparita) il picker mostra solo la nota, non un cuid al posto del cliente.
    clientName: n.clientId ? (clientNames.get(n.clientId) ?? null) : null,
    projectId: n.projectId,
    projectName: n.projectId ? (projectNames.get(n.projectId) ?? null) : null,
  }));
}

/** Collega una nota esistente a un task in più (picker "collega nota" nell'edit task). */
export async function assignNoteTask(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canCreateNotes(actor));
  const data = assignNoteTaskSchema.parse(input);
  const note = await noteRepo.findById(data.id);
  if (!note || !canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  const task = await taskRepo.findById(data.taskId);
  if (!task || !canAccessTask(actor, task)) throw new NotFoundError("Task non trovato");
  await noteRepo.addTask(data.id, data.taskId);
}

/** Scollega una nota da UN task (una nota può averne più di uno collegato). */
export async function unlinkNoteTask(
  actor: AuthUser,
  input: unknown,
): Promise<void> {
  requirePermission(canCreateNotes(actor));
  const data = unlinkNoteTaskSchema.parse(input);
  const note = await noteRepo.findById(data.id);
  if (!note || !canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  await noteRepo.removeTask(data.id, data.taskId);
}

/** Id dei task collegati a una nota (per la sezione "Collegamenti" dell'editor: una nota può averne più di uno). */
export async function listNoteTaskIds(actor: AuthUser, id: string): Promise<string[]> {
  requirePermission(canReadNotes(actor));
  const note = await noteRepo.findById(id);
  if (!note || !canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  return noteRepo.listTaskIdsForNote(id);
}

export async function getNote(actor: AuthUser, id: string): Promise<NoteData> {
  requirePermission(canReadNotes(actor));
  const note = await noteRepo.findById(id);
  // NotFound (non Forbidden) per non rivelare l'esistenza di una nota privata.
  if (!note || !canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  return note;
}

/**
 * Lookup per ID esterno (import idempotenti): null se non esiste (per un
 * import e' un esito normale, non un errore). Include note cancellate.
 * Una nota esistente ma non visibile risponde NotFound (privacy vera).
 */
export async function getNoteByExternalId(
  actor: AuthUser,
  externalId: string,
): Promise<NoteData | null> {
  requirePermission(canCreateNotes(actor));
  const note = await noteRepo.findByExternalId(externalId);
  if (!note) return null;
  if (!canViewNote(actor, note)) throw new NotFoundError("Nota non trovata");
  return note;
}

/**
 * Fotografia di una nota per l'audit: **né titolo né contenuto**.
 *
 * Le note hanno privacy vera (`note.permissions.ts`): nessun bypass owner o
 * admin. L'audit invece lo legge chi ha `audit:read` — di default gli admin —
 * che su una nota privata non ha alcun accesso. Copiare lì titolo e corpo
 * significherebbe aggirare quella privacy dal registro. Restano identità,
 * collegamenti e visibilità: chi ha fatto cosa, su quale nota; il testo resta
 * dietro i permessi della nota.
 */
function auditNote(note: NoteData) {
  // Elenco esplicito, non "tutto tranne": un campo aggiunto domani a NoteData
  // non deve entrare nell'audit per distrazione. Qui si aggiunge di proposito.
  return {
    id: note.id,
    authorId: note.authorId,
    type: note.type,
    kind: note.kind,
    externalId: note.externalId,
    folderId: note.folderId,
    clientId: note.clientId,
    leadId: note.leadId,
    projectId: note.projectId,
    quoteId: note.quoteId,
    invoiceId: note.invoiceId,
    isPublic: note.isPublic,
    allowedViewerIds: note.allowedViewerIds,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    deletedAt: note.deletedAt,
  };
}

/**
 * Evento timeline di una nota nuova (creata o duplicata) legata a un cliente.
 * Tipo distinto per le voci KB: nella timeline del cliente "ha scritto una
 * nota" e "ha aggiunto una voce di knowledge base" sono due fatti diversi, e
 * la vista cliente li filtra per tipo.
 */
async function recordNoteCreatedTimeline(actor: AuthUser, note: NoteData): Promise<void> {
  if (!note.clientId) return;
  const isKnowledge = note.kind === "KNOWLEDGE";
  await recordTimelineEvent({
    entityType: "Note",
    entityId: note.id,
    clientId: note.clientId,
    type: isKnowledge ? "knowledge_created" : "note_created",
    title: isKnowledge
      ? note.title
        ? `Knowledge base: ${note.title}`
        : "Nuova voce di knowledge base"
      : note.title
        ? `Nota: ${note.title}`
        : "Nuova nota",
    description: note.content.slice(0, 200),
    createdById: actor.id,
  });
}

export async function createNote(
  actor: AuthUser,
  input: unknown,
): Promise<NoteData> {
  requirePermission(canCreateNotes(actor));
  const data = createNoteSchema.parse(input);
  if (data.folderId) await assertFolderForKind(actor, data.folderId, data.kind);
  // Visibilità di default: sia una nota operativa che una voce KB nascono
  // PUBBLICHE se il chiamante non si esprime — la conoscenza è del team.
  // `?? ` e non `||`: un `false` esplicito (nota volutamente privata) deve
  // restare false.
  const isPublic = data.isPublic ?? true;
  // Un foglio nasce sempre con righe e colonne vere (id stabili) anche se il
  // chiamante passa un segnaposto: due client che aprono la nota nuova
  // seminano il doc collab dallo stesso contenuto, quindi dagli stessi id.
  const content = data.type === "SHEET" ? serializeSheet(parseSheetContent(data.content)) : data.content;
  const note = await noteRepo.create({ ...data, content, isPublic, authorId: actor.id });
  await recordNoteCreatedTimeline(actor, note);

  // @mention nel contenuto: best-effort, non deve mai far fallire la nota già
  // creata (stessa dottrina di notifyUsers altrove). Cut V1 (vedi piano
  // Fase 3): i create-dialog di lead/quote/invoice/communication non fanno
  // ancora questo parsing — coperti in edit dalla Fase 4 (mention nei campi
  // collaborativi, via sidecar).
  try {
    const mentioned = extractMentionIds(note.content);
    if (mentioned.length > 0) {
      await notifyUsers(
        {
          type: "mention",
          entityType: "note",
          entityId: note.id,
          entityLabel: note.title || "Nota",
          url: appUrl(`/dashboard/note/${note.id}`),
          mentionedUserIds: mentioned,
          actorUserId: actor.id,
        },
        { actorId: actor.id },
      );
    }
  } catch (error) {
    console.error("[notes] notifica mention fallita:", error);
  }

  await writeAuditLog({
    ...auditActor(actor),
    action: "note.created",
    entityType: "Note",
    entityId: note.id,
    after: auditNote(note),
  });

  return note;
}

export async function updateNote(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<NoteData> {
  const existing = await noteRepo.findById(id);
  // NotFound se non visibile: privacy vera, non si conferma l'esistenza.
  if (!existing || !canViewNote(actor, existing)) throw new NotFoundError("Nota non trovata");
  requirePermission(
    canEditNote(actor, existing),
    "Solo l'autore o gli utenti autorizzati possono modificare",
  );
  const data = updateNoteSchema.parse(input);
  if (existing.type === "SHEET" && data.content !== undefined) {
    // Un JSON rotto non deve diventare un foglio vuoto (perdendo i dati):
    // si rifiuta. Quello valido si normalizza (limiti, celle orfane).
    const sheet = parseSheetContentStrict(data.content);
    if (!sheet) throw new ValidationError("Contenuto del foglio non valido");
    data.content = serializeSheet(sheet);
  }
  const updated = await noteRepo.update(id, data);
  await writeAuditLog({
    ...auditActor(actor),
    action: "note.updated",
    entityType: "Note",
    entityId: id,
    before: auditNote(existing),
    // `campi` e non i valori: senza titolo e contenuto, un before/after
    // spogliati sarebbero identici su una modifica di solo testo, e l'entry
    // direbbe che non è successo niente. I NOMI dei campi toccati sono la
    // parte di "cosa" che si può registrare senza copiare la nota.
    after: { ...auditNote(updated), campi: Object.keys(data) },
  });
  return updated;
}

export async function deleteNote(actor: AuthUser, id: string): Promise<void> {
  const existing = await noteRepo.findById(id);
  if (!existing || !canViewNote(actor, existing)) throw new NotFoundError("Nota non trovata");
  requirePermission(
    canEditNote(actor, existing),
    "Solo l'autore o gli utenti autorizzati possono cancellare",
  );
  await noteRepo.softDelete(id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "note.deleted",
    entityType: "Note",
    entityId: id,
    before: auditNote(existing),
  });
}

/** Titolo della copia: "<titolo> (copia)", nel limite dei 200 caratteri del campo. */
export function duplicateTitle(title: string | null): string {
  const suffix = " (copia)";
  return `${(title || "Nota senza titolo").slice(0, 200 - suffix.length)}${suffix}`;
}

/**
 * Riscrive nel contenuto i riferimenti agli allegati copiati (id vecchio →
 * nuovo). Due formati:
 * - TEXT (HTML): le immagini dell'editor puntano a `/api/v1/attachments/<id>/…`;
 * - CANVAS (JSON Excalidraw): la mappa `files` tiene fileId → { attachmentId }.
 * Un canvas senza immagini (array legacy) o illeggibile resta com'è.
 */
export function remapAttachmentIds(
  content: string,
  type: NoteData["type"],
  idMap: Map<string, string>,
): string {
  // Un foglio non contiene allegati.
  if (idMap.size === 0 || type === "SHEET") return content;
  if (type === "TEXT") {
    let out = content;
    for (const [oldId, newId] of idMap) {
      out = out.replaceAll(`/api/v1/attachments/${oldId}/`, `/api/v1/attachments/${newId}/`);
    }
    return out;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return content;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return content;
  const files = (parsed as { files?: unknown }).files;
  if (typeof files !== "object" || files === null) return content;
  for (const ref of Object.values(files as Record<string, unknown>)) {
    if (!isCanvasFileRef(ref)) continue;
    const newId = idMap.get(ref.attachmentId);
    if (newId) ref.attachmentId = newId;
  }
  return JSON.stringify(parsed);
}

/**
 * Copia i file degli allegati nello storage con chiavi nuove: la copia deve
 * essere indipendente, perché `deleteAttachment` cancella anche l'oggetto
 * fisico e un file condiviso sparirebbe dall'altra nota. Se una copia fallisce
 * a metà, si cancellano quelle già fatte.
 */
async function copyAttachmentFiles(
  files: AttachmentRecord[],
): Promise<DuplicateAttachmentRow[]> {
  if (files.length === 0) return [];
  const provider = createStorageProvider();
  const organizationId = await currentOrganizationId();
  // La copia e' una scelta dell'utente e scrive byte veri nel bucket: rientra nella quota di spazio.
  await assertStorageAvailable(
    organizationId,
    files.reduce((total, file) => total + file.fileSize, 0),
  );
  const rows: DuplicateAttachmentRow[] = [];
  try {
    for (const file of files) {
      const storageKey = generateStorageKey(organizationId, "note", file.fileName, file.clientId ?? undefined);
      await provider.put(storageKey, await provider.get(file.storageKey), file.mimeType);
      rows.push({
        sourceId: file.id,
        fileName: file.fileName,
        storageBackend: file.storageBackend,
        storageKey,
        fileSize: file.fileSize,
        mimeType: file.mimeType,
        clientId: file.clientId,
      });
    }
  } catch (error) {
    await deleteStorageKeys(rows.map((r) => r.storageKey));
    throw error;
  }
  return rows;
}

/** Pulizia best-effort dei file copiati quando la copia non va a buon fine. */
async function deleteStorageKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const provider = createStorageProvider();
  for (const key of keys) {
    try {
      await provider.delete(key);
    } catch (error) {
      console.error("[notes] pulizia file della copia fallita:", error);
    }
  }
}

/**
 * Duplica una nota (o voce KB) in una copia indipendente da modificare.
 *
 * Basta poter VEDERE l'originale (più il permesso di creare note): copiare non
 * modifica la nota di partenza. La copia è di chi la crea, sta nella stessa
 * cartella subito dopo l'originale e ne eredita il pubblico: stessi
 * `isPublic`/`allowedViewerIds`, con l'autore originale aggiunto tra gli
 * autorizzati se a copiare è qualcun altro — così una nota privata non
 * diventa visibile a meno persone di prima, né a di più.
 *
 * Non si copiano pin, task collegati, commenti, revisioni né `externalId`
 * (unique). Le @mention non vengono ri-notificate: chi è menzionato è già
 * stato avvisato dall'originale. Il contenuto è quello di `Note.content`: se
 * qualcuno sta modificando l'originale in quel momento, le ultime modifiche
 * non ancora scritte dal sidecar (debounce 2–10 s) restano fuori dalla copia.
 */
export async function duplicateNote(actor: AuthUser, id: string): Promise<NoteData> {
  requirePermission(canCreateNotes(actor));
  const source = await noteRepo.findById(id);
  // NotFound se non visibile: privacy vera, non si conferma l'esistenza.
  if (!source || !canViewNote(actor, source)) throw new NotFoundError("Nota non trovata");

  const allowedViewerIds = [...new Set([...source.allowedViewerIds, source.authorId])].filter(
    (userId) => userId !== actor.id,
  );
  const attachments = await copyAttachmentFiles(
    await attachmentRepo.listForEntity("note", source.id),
  );

  let copy: NoteData;
  try {
    copy = await noteRepo.createDuplicate({
      source,
      data: {
        authorId: actor.id,
        title: duplicateTitle(source.title),
        type: source.type,
        content: source.content,
        leadId: source.leadId,
        projectId: source.projectId,
        quoteId: source.quoteId,
        invoiceId: source.invoiceId,
        color: source.color,
        isPublic: source.isPublic,
        allowedViewerIds,
      },
      attachments,
      uploadedById: actor.id,
      buildContent: (idMap) => remapAttachmentIds(source.content, source.type, idMap),
    });
  } catch (error) {
    await deleteStorageKeys(attachments.map((a) => a.storageKey));
    throw error;
  }
  // Solo ora le righe degli allegati esistono: una lettura dell'usato prima le avrebbe perse.
  if (attachments.length > 0) invalidateStorageUsed(await currentOrganizationId());

  await recordNoteCreatedTimeline(actor, copy);
  await writeAuditLog({
    ...auditActor(actor),
    action: "note.duplicated",
    entityType: "Note",
    entityId: copy.id,
    after: { ...auditNote(copy), sourceId: source.id },
  });
  return copy;
}

/**
 * Imposta la visibilità (pubblica/privata + utenti autorizzati). Solo il creatore
 * della nota può cambiarne la condivisione.
 */
export async function setNoteVisibility(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<NoteData> {
  const existing = await noteRepo.findById(id);
  if (!existing || !canViewNote(actor, existing)) throw new NotFoundError("Nota non trovata");
  requirePermission(
    canSetNoteVisibility(actor, existing),
    "Solo il creatore della nota può cambiarne la visibilità",
  );
  const data = setNoteVisibilitySchema.parse(input);
  const updated = await noteRepo.setVisibility(id, data);
  // Cambiare chi vede una nota è un cambio di permessi, non di contenuto: va
  // tracciato come tale, ed è la scrittura che l'import fa su OGNI nota nuova.
  await writeAuditLog({
    ...auditActor(actor),
    action: "note.visibility_changed",
    entityType: "Note",
    entityId: id,
    before: { isPublic: existing.isPublic, allowedViewerIds: existing.allowedViewerIds },
    after: { isPublic: updated.isPublic, allowedViewerIds: updated.allowedViewerIds },
  });
  return updated;
}

/** Note nel cestino (soft-deleted), le più recenti prima. */
export async function listDeletedNotes(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedNotes> {
  requirePermission(canReadNotes(actor));
  return noteRepo.listDeleted(actor.id, listDeletedNotesQuerySchema.parse(query ?? {}));
}

export async function restoreNote(
  actor: AuthUser,
  id: string,
): Promise<NoteData> {
  const existing = await noteRepo.findDeletedById(id);
  if (!existing || !canViewNote(actor, existing)) {
    throw new NotFoundError("Nota non trovata nel cestino");
  }
  requirePermission(
    canEditNote(actor, existing),
    "Solo l'autore o gli utenti autorizzati possono ripristinare",
  );
  const restored = await noteRepo.restore(id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "note.restored",
    entityType: "Note",
    entityId: id,
    after: auditNote(restored),
  });
  return restored;
}

/**
 * Svuota il cestino (eliminazione definitiva). Owner/admin/manage svuotano tutte le
 * note che possono vedere (pubbliche + proprie + condivise con loro); un member
 * elimina definitivamente solo le proprie. Le note private altrui — che l'attore
 * non vede (privacy vera) — non vengono mai toccate.
 */
export async function emptyNoteTrash(actor: AuthUser): Promise<number> {
  requirePermission(canCreateNotes(actor));
  const scope = hasModuleAccess(actor, "notes", "manage")
    ? noteRepo.visibilityWhere(actor.id)
    : { authorId: actor.id };
  return noteRepo.purgeDeleted(scope);
}
