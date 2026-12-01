import { type Prisma } from "@/generated/prisma/client";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { createStorageProvider, generateStorageKey } from "@/lib/storage";
import { sanitizeSvg, SVG_MIME_TYPE } from "@/lib/svg-sanitize";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listFileFolders } from "@/modules/file-folders/file-folder.service";
import {
  canManageFileShares,
  canReadFileShares,
} from "@/modules/file-shares/file-share.permissions";
import { canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { canReadCandidates, canWriteCandidates } from "@/modules/candidates/candidate.permissions";
import { canReadLeads } from "@/modules/leads/lead.permissions";
import { canEditNote, canViewNote } from "@/modules/notes/note.permissions";
import * as noteRepo from "@/modules/notes/note.repository";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { canReadQuotes } from "@/modules/quotes/quote.permissions";
import { canAccessTask } from "@/modules/tasks/task.permissions";
import * as taskRepo from "@/modules/tasks/task.repository";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import {
  assertStorageAvailable,
  getStorageUsedBytes,
  invalidateStorageUsed,
} from "@/modules/subscriptions/subscription.storage";
import * as attachmentRepo from "./attachment.repository";
import {
  canDeleteDirectFile,
  canDownloadAttachment,
  canMoveFile,
  canRenameFile,
  canUploadAttachment,
  canUploadDirectFile,
  canViewFileManager,
} from "./attachment.permissions";
import {
  ALLOWED_MIME_TYPES,
  ATTACHMENT_ENTITY_TYPES,
  attachmentEntityTypeSchema,
  DIRECT_FILE_FILTER,
  listFilesQuerySchema,
  MAX_UPLOAD_BYTES,
  moveFileSchema,
  normalizeMimeType,
  renameFileSchema,
  uploadDirectFileSchema,
  uploadMetaSchema,
} from "./attachment.schema";
import type {
  AttachmentEntityType,
  AttachmentRecord,
  DirectFilePayload,
  PaginatedAttachments,
  StorageBucket,
  StorageUsage,
  UploadAttachmentInput,
} from "./attachment.types";

/**
 * MIME testuali senza una firma binaria affidabile: esentati dal controllo
 * dei magic bytes (restano comunque soggetti alla whitelist ALLOWED_MIME_TYPES).
 */
const MAGIC_BYTE_EXEMPT_MIME_TYPES = new Set(["text/plain", "text/csv"]);

/**
 * Firme note (magic bytes) per i tipi MIME consentiti che ne dispongono. I
 * formati Office basati su ZIP (docx/xlsx) e application/zip condividono la
 * firma PK: non è possibile distinguerli in modo affidabile a livello di
 * magic bytes, quindi si verifica solo l'appartenenza alla famiglia ZIP.
 */
const MAGIC_BYTE_SIGNATURES: Record<string, number[][]> = {
  "application/pdf": [[0x25, 0x50, 0x44, 0x46]], // %PDF
  "image/png": [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  "image/jpeg": [[0xff, 0xd8, 0xff]],
  "image/gif": [
    [0x47, 0x49, 0x46, 0x38, 0x37, 0x61], // GIF87a
    [0x47, 0x49, 0x46, 0x38, 0x39, 0x61], // GIF89a
  ],
  "application/zip": [
    [0x50, 0x4b, 0x03, 0x04],
    [0x50, 0x4b, 0x05, 0x06],
    [0x50, 0x4b, 0x07, 0x08],
  ],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    [0x50, 0x4b, 0x03, 0x04],
  ],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
    [0x50, 0x4b, 0x03, 0x04],
  ],
  // Formati Office legacy: OLE Compound File Binary.
  "application/msword": [[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]],
  "application/vnd.ms-excel": [[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]],
};

function bufferStartsWith(data: Buffer, signature: number[]): boolean {
  if (data.length < signature.length) return false;
  return signature.every((byte, i) => data[i] === byte);
}

/** WEBP: contenitore RIFF con marcatore "WEBP" all'offset 8. */
function isWebp(data: Buffer): boolean {
  return (
    bufferStartsWith(data, [0x52, 0x49, 0x46, 0x46]) &&
    data.length >= 12 &&
    bufferStartsWith(data.subarray(8, 12), [0x57, 0x45, 0x42, 0x50])
  );
}

/**
 * Verifica che i byte iniziali del file (magic bytes) corrispondano al tipo
 * MIME dichiarato dal client, per impedire che contenuto arbitrario venga
 * caricato mascherato da un tipo consentito (es. eseguibile rinominato in
 * .png). Conservativo: i tipi senza firma nota o esentati non vengono
 * bloccati, per non rifiutare file legittimi.
 */
function matchesDeclaredMimeType(mimeType: string, data: Buffer): boolean {
  if (MAGIC_BYTE_EXEMPT_MIME_TYPES.has(mimeType)) return true;
  if (mimeType === "image/webp") return isWebp(data);
  const signatures = MAGIC_BYTE_SIGNATURES[mimeType];
  if (!signatures) return true;
  return signatures.some((sig) => bufferStartsWith(data, sig));
}

/**
 * Controllo per-item per gli allegati delle note: al posto del permesso di
 * modulo (le note sono accessibili a tutti i ruoli, vedi CLAUDE.md) vale la
 * visibilità della nota — privacy vera, nessun bypass owner/admin, stessa
 * regola di note.permissions.ts. `mode: "edit"` per upload, `"view"` per
 * lista/download.
 */
async function requireNoteAccess(
  actor: AuthUser,
  noteId: string,
  mode: "view" | "edit",
): Promise<void> {
  const note = await attachmentRepo.findNoteVisibility(noteId);
  if (!note) throw new NotFoundError("Nota non trovata");
  const allowed =
    mode === "edit" ? canEditNote(actor, note) : canViewNote(actor, note);
  requirePermission(allowed, "Accesso alla nota negato");
}

/**
 * Autorizzazione per-entità di un allegato. Il permesso sul modulo
 * `attachments` (upload = "write", download = "read"/"manage" per gli
 * economici) resta la prima barriera, ma NON basta: senza il controllo
 * sull'entità collegata un member con `attachments:read` scaricherebbe gli
 * allegati di un task privato altrui o di clienti/lead/preventivi/fatture su
 * cui il suo livello di modulo non gli dà lettura. Qui si aggiunge quella
 * verifica, con NotFoundError per non rivelare l'esistenza dell'entità.
 *
 * `mode: "edit"` per upload/delete (permesso di modulo "write"), `"view"` per
 * lista/download. Le note seguono la privacy vera (nessun permesso di modulo).
 */
async function requireEntityAccess(
  actor: AuthUser,
  entityType: AttachmentEntityType,
  entityId: string,
  mode: "view" | "edit",
): Promise<void> {
  if (entityType === "note") {
    await requireNoteAccess(actor, entityId, mode);
    return;
  }

  // 1) Barriera di modulo sugli allegati (invariata rispetto a prima).
  if (mode === "edit") {
    requirePermission(canUploadAttachment(actor), "Solo owner/admin");
  } else {
    requirePermission(canDownloadAttachment(actor, entityType));
  }

  // 2) Accesso all'entità collegata: privacy vera sui task, lettura di modulo
  //    per le altre entità (stesse regole che governano l'entità altrove).
  switch (entityType) {
    case "task": {
      const task = await taskRepo.findById(entityId);
      if (!task || !canAccessTask(actor, task)) {
        throw new NotFoundError("Task non trovato");
      }
      return;
    }
    case "client":
      if (!canReadClients(actor)) throw new NotFoundError("Cliente non trovato");
      return;
    case "lead":
      if (!canReadLeads(actor)) throw new NotFoundError("Lead non trovato");
      return;
    case "candidate": {
      // Come le condivisioni: il CV lo consulta chi legge i candidati, lo
      // aggiunge o lo toglie solo chi li può modificare.
      const consentito =
        mode === "edit" ? canWriteCandidates(actor) : canReadCandidates(actor);
      if (!consentito) throw new NotFoundError("Candidato non trovato");
      return;
    }
    case "project":
      if (!canReadProjects(actor)) throw new NotFoundError("Progetto non trovato");
      return;
    case "quote":
      if (!canReadQuotes(actor)) throw new NotFoundError("Preventivo non trovato");
      return;
    case "invoice":
      if (!canReadInvoices(actor)) throw new NotFoundError("Fattura non trovata");
      return;
    case "file_share": {
      // Unico caso con una regola diversa per modalità: consultare i file di
      // una condivisione segue la lettura del modulo, aggiungerli o rimuoverli
      // la sua gestione (creare/revocare un link è "manage"). Chi arriva dal
      // link pubblico non passa di qui: non è un utente.
      const consentito =
        mode === "edit" ? canManageFileShares(actor) : canReadFileShares(actor);
      if (!consentito) throw new NotFoundError("Condivisione non trovata");
      return;
    }
    default:
      // Entity type sconosciuto (dato DB corrotto/valore fuori enum): fail-closed,
      // mai concedere l'accesso per assenza di un caso corrispondente.
      throw new NotFoundError("Entità collegata non valida");
  }
}

/**
 * Coppia entità di un allegato già persistito, oppure `null` se è un
 * CARICAMENTO DIRETTO (entityType/entityId entrambi null, organizzato in
 * FileFolder): quei file si autorizzano con la visibilità della cartella, non
 * con l'entità collegata (vedi requireDirectFileAccess). Una riga con uno solo
 * dei due campi valorizzato è incoerente: fail-closed con NotFoundError.
 */
function linkedEntityOf(record: AttachmentRecord): {
  entityType: AttachmentEntityType;
  entityId: string;
} | null {
  if (!record.entityType && !record.entityId) return null;
  if (!record.entityType || !record.entityId) {
    throw new NotFoundError("Allegato non trovato");
  }
  return {
    entityType: attachmentEntityTypeSchema.parse(record.entityType),
    entityId: record.entityId,
  };
}

/** Id delle cartelle file effettivamente raggiungibili dall'attore. */
async function visibleFolderIds(actor: AuthUser): Promise<Set<string>> {
  const folders = await listFileFolders(actor);
  return new Set(folders.map((f) => f.id));
}

/**
 * Cartella di destinazione di un upload/spostamento: `null` è la radice dei
 * caricamenti diretti, sempre ammessa per chi ha il permesso di modulo; una
 * cartella non raggiungibile (privata altrui, o dentro un antenato privato) non
 * esiste per l'attore.
 */
async function requireVisibleFolder(
  actor: AuthUser,
  folderId: string | null,
): Promise<void> {
  if (!folderId) return;
  if (!(await visibleFolderIds(actor)).has(folderId)) {
    throw new NotFoundError("Cartella non trovata");
  }
}

/**
 * Autorizzazione di un CARICAMENTO DIRETTO, che non ha un'entità da cui
 * derivare i permessi: vale il permesso sul modulo allegati ("read" per
 * lista/download, "write" per le modifiche) più la visibilità della cartella
 * che lo contiene — un file in una cartella privata altrui non esiste per chi
 * non la vede (NotFoundError, come per le entità non accessibili). I file nella
 * radice sono visibili a chiunque abbia il permesso di modulo.
 */
async function requireDirectFileAccess(
  actor: AuthUser,
  record: AttachmentRecord,
  mode: "view" | "edit",
): Promise<void> {
  requirePermission(
    mode === "edit" ? canUploadDirectFile(actor) : canViewFileManager(actor),
  );
  if (record.folderId && !(await visibleFolderIds(actor)).has(record.folderId)) {
    throw new NotFoundError("Allegato non trovato");
  }
}

/**
 * Pipeline di validazione del contenuto caricato, comune ai file legati a
 * un'entità e ai caricamenti diretti: file vuoto → dimensione massima →
 * whitelist MIME → corrispondenza dei magic bytes col tipo dichiarato.
 *
 * Il MIME viene normalizzato al confine (alias browser/OS → tipo canonico)
 * prima della whitelist e del controllo magic bytes, e il tipo normalizzato
 * viene ritornato: è quello che va salvato e passato allo storage.
 *
 * Esportata perché anche i caricamenti delle condivisioni esterne (file messi
 * nel link e file ricevuti da fuori) devono passare da QUESTA pipeline: un
 * upload che arriva dall'esterno non può avere controlli più deboli di uno
 * interno, e duplicarli altrove significherebbe farli divergere.
 */
export function assertUploadablePayload(file: DirectFilePayload): {
  mimeType: string;
  data: Buffer;
  size: number;
} {
  if (!file.data || file.size <= 0) {
    throw new ValidationError("File vuoto");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new ValidationError("File troppo grande");
  }
  const mimeType = normalizeMimeType(file.mimeType);
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new ValidationError(`Tipo file non consentito: ${file.mimeType}`);
  }
  // SVG: niente magic bytes, la "firma" è la radice <svg>. Si salvano i byte
  // SANIFICATI, non quelli ricevuti — da qui la dimensione ricalcolata.
  if (mimeType === SVG_MIME_TYPE) {
    const clean = sanitizeSvg(file.data);
    if (!clean) {
      throw new ValidationError(
        "Contenuto file non corrispondente al tipo dichiarato",
      );
    }
    return { mimeType, data: clean, size: clean.byteLength };
  }
  if (!matchesDeclaredMimeType(mimeType, file.data)) {
    throw new ValidationError(
      "Contenuto file non corrispondente al tipo dichiarato",
    );
  }
  return { mimeType, data: file.data, size: file.size };
}

export async function uploadAttachment(
  actor: AuthUser,
  input: UploadAttachmentInput,
): Promise<AttachmentRecord> {
  const meta = uploadMetaSchema.parse({
    entityType: input.entityType,
    entityId: input.entityId,
  });
  await requireEntityAccess(actor, meta.entityType, meta.entityId, "edit");

  const verified = assertUploadablePayload(input);

  let clientId = input.clientId;
  if (!clientId) {
    try {
      clientId =
        (await attachmentRepo.resolveClientId(
          meta.entityType,
          meta.entityId,
        )) ?? undefined;
    } catch (error) {
      console.error("[attachments] risoluzione clientId fallita:", error);
    }
  }

  const organizationId = await currentOrganizationId();
  await assertStorageAvailable(organizationId, verified.size);
  const provider = createStorageProvider();
  const key = generateStorageKey(organizationId, meta.entityType, input.fileName, clientId);
  await provider.put(key, verified.data, verified.mimeType);

  const record = await attachmentRepo.create({
    entityType: meta.entityType,
    entityId: meta.entityId,
    fileName: input.fileName,
    storageBackend: provider.backend,
    storageKey: key,
    fileSize: verified.size,
    mimeType: verified.mimeType,
    uploadedById: actor.id,
    // Cliente denormalizzato sulla riga: stesso valore già risolto per la
    // chiave S3, così le viste e le somme per cliente non devono ricostruire
    // la catena entità → cliente a ogni query.
    clientId: clientId ?? null,
  });
  invalidateStorageUsed(organizationId);
  return record;
}

/**
 * Caricamento diretto: file senza entità collegata, organizzato nell'albero
 * delle cartelle file (`folderId` null = radice). Stessa pipeline di
 * validazione dell'upload su entità; al posto del controllo sull'entità vale il
 * permesso di scrittura sul modulo più la visibilità della cartella scelta.
 */
export async function uploadDirectFile(
  actor: AuthUser,
  input: unknown,
  file: DirectFilePayload,
): Promise<AttachmentRecord> {
  requirePermission(canUploadDirectFile(actor));
  const data = uploadDirectFileSchema.parse(input ?? {});
  await requireVisibleFolder(actor, data.folderId);
  const verified = assertUploadablePayload(file);

  const organizationId = await currentOrganizationId();
  await assertStorageAvailable(organizationId, verified.size);
  const provider = createStorageProvider();
  const key = generateStorageKey(organizationId, null, file.fileName);
  await provider.put(key, verified.data, verified.mimeType);

  const record = await attachmentRepo.create({
    entityType: null,
    entityId: null,
    fileName: file.fileName,
    storageBackend: provider.backend,
    storageKey: key,
    fileSize: verified.size,
    mimeType: verified.mimeType,
    uploadedById: actor.id,
    folderId: data.folderId,
    clientId: null,
  });
  invalidateStorageUsed(organizationId);
  return record;
}

export async function listAttachments(
  actor: AuthUser,
  entityType: AttachmentEntityType,
  entityId: string,
  options: { limit?: number } = {},
): Promise<AttachmentRecord[]> {
  await requireEntityAccess(actor, entityType, entityId, "view");
  return attachmentRepo.listForEntity(entityType, entityId, options.limit);
}

/**
 * Pagina allegati col totale vero, per l'agente: caricare tutti i file di
 * un'entità per mostrarne dieci è spreco, e un totale troncato è una bugia.
 * Stessi controlli di accesso di `listAttachments`.
 */
export async function listAttachmentsPage(
  actor: AuthUser,
  entityType: AttachmentEntityType,
  entityId: string,
  limit: number,
): Promise<{ items: AttachmentRecord[]; total: number }> {
  await requireEntityAccess(actor, entityType, entityId, "view");
  const [items, total] = await Promise.all([
    attachmentRepo.listForEntity(entityType, entityId, limit),
    attachmentRepo.countForEntity(entityType, entityId),
  ]);
  return { items, total };
}

/**
 * Record di un allegato visibile all'attore, SENZA leggere lo storage. Utile a
 * chi deve decidere (es. preview vs download) prima di scaricare il contenuto.
 * Stessi controlli di getAttachmentForDownload, che la riusa.
 */
export async function getAttachmentRecord(
  actor: AuthUser,
  id: string,
): Promise<AttachmentRecord> {
  const record = await attachmentRepo.findById(id);
  if (!record) throw new NotFoundError("Allegato non trovato");
  const linked = linkedEntityOf(record);
  if (linked) {
    await requireEntityAccess(actor, linked.entityType, linked.entityId, "view");
  } else {
    await requireDirectFileAccess(actor, record, "view");
  }
  return record;
}

/**
 * Contenuto dallo storage di un record GIÀ autorizzato (getAttachmentRecord):
 * non ripete i controlli — da chiamare SOLO con un record ottenuto per lo
 * stesso attore nella stessa richiesta, mai con record arbitrari.
 */
export async function readAttachmentContent(
  record: AttachmentRecord,
): Promise<Buffer> {
  const provider = createStorageProvider();
  return provider.get(record.storageKey);
}

export async function getAttachmentForDownload(
  actor: AuthUser,
  id: string,
): Promise<{ record: AttachmentRecord; data: Buffer }> {
  const record = await getAttachmentRecord(actor, id);
  return { record, data: await readAttachmentContent(record) };
}

export async function deleteAttachment(
  actor: AuthUser,
  id: string,
): Promise<AttachmentRecord> {
  const record = await attachmentRepo.findById(id);
  if (!record) throw new NotFoundError("Allegato non trovato");
  const linked = linkedEntityOf(record);
  if (linked) {
    await requireEntityAccess(actor, linked.entityType, linked.entityId, "edit");
  } else {
    await requireDirectFileAccess(actor, record, "edit");
    requirePermission(
      canDeleteDirectFile(actor, record),
      "Non puoi eliminare questo file",
    );
  }

  try {
    const provider = createStorageProvider();
    await provider.delete(record.storageKey);
  } catch (error) {
    console.error("[attachments] delete storage fallita:", error);
  }
  const deleted = await attachmentRepo.softDelete(id);
  invalidateStorageUsed(await currentOrganizationId());
  return deleted;
}

/**
 * Clausola di sicurezza della vista documentale globale: unione (OR) dei soli
 * ambiti che l'attore può davvero vedere. Va sempre in AND con i filtri della
 * query — un filtro dell'utente può restringere questo insieme, mai allargarlo.
 *
 * Tre rami: entità autorizzate a livello di modulo (stesso doppio controllo di
 * requireEntityAccess: permesso sugli allegati + lettura dell'entità), entità
 * con privacy per riga (note e task, risolte in due passi), caricamenti diretti
 * (radice + cartelle raggiungibili).
 */
async function buildVisibilityWhere(
  actor: AuthUser,
): Promise<Prisma.AttachmentWhereInput> {
  const branches: Prisma.AttachmentWhereInput[] = [];

  // 1) Entità senza privacy per riga. `canDownloadAttachment` tiene fuori
  //    preventivi e fatture a chi non ha "manage" (ECONOMIC_ENTITY_TYPES).
  const moduleGated: { type: AttachmentEntityType; readable: boolean }[] = [
    { type: "client", readable: canReadClients(actor) },
    { type: "lead", readable: canReadLeads(actor) },
    { type: "candidate", readable: canReadCandidates(actor) },
    { type: "project", readable: canReadProjects(actor) },
    { type: "quote", readable: canReadQuotes(actor) },
    { type: "invoice", readable: canReadInvoices(actor) },
    // I file di una condivisione si leggono con il modulo file_shares: chi non
    // ce l'ha non li vede nella vista documentale (stessa regola di
    // requireEntityAccess in modalità "view").
    { type: "file_share", readable: canReadFileShares(actor) },
  ];
  const allowedTypes = moduleGated
    .filter((e) => e.readable && canDownloadAttachment(actor, e.type))
    .map((e) => e.type);
  if (allowedTypes.length > 0) branches.push({ entityType: { in: allowedTypes } });

  // 2) Note e task: la privacy è per riga e la relazione è polimorfica (nessuna
  //    FK su cui filtrare in SQL), quindi si procede in due passi — id delle
  //    entità che hanno allegati, poi filtro di visibilità applicativo. Il
  //    volume degli id è quello dei file caricati, non dell'intera tabella
  //    note/task: accettabile per la V1 interna; se diventasse il collo di
  //    bottiglia servirebbe denormalizzare la visibilità sulla riga Attachment.
  const [noteIds, taskIds] = await Promise.all([
    attachmentRepo.listLinkedEntityIds("note"),
    attachmentRepo.listLinkedEntityIds("task"),
  ]);

  // Le note non passano dal permesso di modulo (privacy vera, come in
  // requireNoteAccess): conta solo la visibilità della singola nota.
  const visibleNotes = await noteRepo.visibleIds(actor.id, noteIds);
  if (visibleNotes.size > 0) {
    branches.push({ entityType: "note", entityId: { in: [...visibleNotes] } });
  }

  if (taskIds.length > 0 && canDownloadAttachment(actor, "task")) {
    const tasks = await taskRepo.boardTasksByIds(taskIds);
    const visibleTasks = tasks
      .filter((task) => canAccessTask(actor, task))
      .map((task) => task.id);
    if (visibleTasks.length > 0) {
      branches.push({ entityType: "task", entityId: { in: visibleTasks } });
    }
  }

  // 3) Caricamenti diretti: radice + cartelle effettivamente raggiungibili (le
  //    private altrui restano fuori, come nell'albero laterale).
  branches.push({
    entityType: null,
    OR: [{ folderId: null }, { folderId: { in: [...(await visibleFolderIds(actor))] } }],
  });

  return { OR: branches };
}

/**
 * Lista globale paginata dei file (pagina Gestione File). Il gate d'ingresso è
 * `attachments:read`; il resto della sicurezza sta in buildVisibilityWhere.
 */
export async function listAllFiles(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedAttachments> {
  requirePermission(canViewFileManager(actor));
  const parsed = listFilesQuerySchema.parse(query ?? {});
  return attachmentRepo.listAll(await buildVisibilityWhere(actor), parsed);
}

/** Contatori dei caricamenti diretti per cartella (albero laterale); "" = radice. */
export async function getFileCountsByFolder(
  actor: AuthUser,
): Promise<Record<string, number>> {
  requirePermission(canViewFileManager(actor));
  return attachmentRepo.countByFolder(await buildVisibilityWhere(actor));
}

/** Contatori dei file per cliente (sezione Clienti dell'albero laterale). */
export async function getFileCountsByClient(
  actor: AuthUser,
): Promise<Record<string, number>> {
  requirePermission(canViewFileManager(actor));
  return attachmentRepo.countByClient(await buildVisibilityWhere(actor));
}

/**
 * Limite di spazio dell'azienda (fascia o override, letto dal database): `null` = nessun limite,
 * la barra mostra solo le proporzioni. Per Qursor e' sempre `null`.
 */
async function storageQuotaBytes(): Promise<number | null> {
  return (await getEntitlements(await currentOrganizationId())).limits.storageBytes;
}

/**
 * Solo totale e quota, per il riquadro di stato della sidebar: gira a ogni
 * navigazione, quindi niente raggruppamenti. Stesso permesso di getStorageUsage.
 */
export async function getStorageTotal(
  actor: AuthUser,
): Promise<{ totalBytes: number; quotaBytes: number | null }> {
  requirePermission(canViewFileManager(actor));
  const organizationId = await currentOrganizationId();
  const [totalBytes, quotaBytes] = await Promise.all([
    getStorageUsedBytes(organizationId),
    storageQuotaBytes(),
  ]);
  return { totalBytes, quotaBytes };
}

/**
 * Spazio occupato, per la card "Utilizzo storage". A differenza della lista,
 * le somme non sono filtrate per visibilità: i soli byte non rivelano contenuti
 * e la pagina è comunque gated da `attachments:read`. Il totale comprende i PDF
 * generati dei preventivi, che restano dettagliati a parte perché non sono
 * righe Attachment.
 */
export async function getStorageUsage(actor: AuthUser): Promise<StorageUsage> {
  requirePermission(canViewFileManager(actor));
  const sizes = await attachmentRepo.sumSizes();

  // Ogni categoria è presente anche a zero, così la UI non deve gestire buchi.
  const byCategory: Record<string, StorageBucket> = {};
  for (const type of ATTACHMENT_ENTITY_TYPES) {
    byCategory[type] = { bytes: 0, count: 0 };
  }
  byCategory[DIRECT_FILE_FILTER] = { bytes: 0, count: 0 };
  for (const row of sizes.byEntityType) {
    // entityType null = caricamento diretto; un tipo fuori registro (dato
    // storico) crea comunque la sua voce invece di sparire dal totale.
    const key = row.entityType ?? DIRECT_FILE_FILTER;
    const bucket = byCategory[key] ?? { bytes: 0, count: 0 };
    byCategory[key] = {
      bytes: bucket.bytes + row.bytes,
      count: bucket.count + row.count,
    };
  }

  return {
    totalBytes: sizes.total.bytes + sizes.quotePdf.bytes,
    fileCount: sizes.total.count + sizes.quotePdf.count,
    byCategory,
    byClient: sizes.byClient,
    quotePdf: sizes.quotePdf,
    quotaBytes: await storageQuotaBytes(),
  };
}

/**
 * Sposta un file nell'albero delle cartelle (null = radice). Solo per i
 * caricamenti diretti: un file legato a un'entità vive nella sua entità, non
 * nelle cartelle — spostarlo non avrebbe significato.
 */
export async function moveFileToFolder(
  actor: AuthUser,
  input: unknown,
): Promise<AttachmentRecord> {
  requirePermission(canUploadDirectFile(actor));
  const data = moveFileSchema.parse(input);
  const record = await attachmentRepo.findById(data.id);
  if (!record) throw new NotFoundError("Allegato non trovato");
  if (linkedEntityOf(record)) {
    throw new ValidationError(
      "Un file collegato a un'entità non può essere spostato in una cartella",
    );
  }
  await requireDirectFileAccess(actor, record, "edit");
  requirePermission(canMoveFile(actor, record), "Non puoi spostare questo file");
  await requireVisibleFolder(actor, data.folderId);
  return attachmentRepo.moveToFolder(data.id, data.folderId);
}

/**
 * Rinomina un file: cambia solo l'etichetta mostrata, la chiave sullo storage
 * (e quindi l'oggetto S3) resta invariata. Vale per i file diretti e per quelli
 * legati a un'entità, con l'autorizzazione del rispettivo percorso.
 */
export async function renameFile(
  actor: AuthUser,
  input: unknown,
): Promise<AttachmentRecord> {
  const data = renameFileSchema.parse(input);
  const record = await attachmentRepo.findById(data.id);
  if (!record) throw new NotFoundError("Allegato non trovato");
  const linked = linkedEntityOf(record);
  if (linked) {
    await requireEntityAccess(actor, linked.entityType, linked.entityId, "edit");
  } else {
    await requireDirectFileAccess(actor, record, "edit");
  }
  requirePermission(
    canRenameFile(actor, record),
    "Non puoi rinominare questo file",
  );
  return attachmentRepo.rename(data.id, data.fileName);
}
