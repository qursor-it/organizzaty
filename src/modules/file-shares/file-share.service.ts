import { isModuleDisabledForOrganization } from "@/modules/settings/settings.service";
import crypto from "node:crypto";
import { appUrl } from "@/lib/app-url";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  InvalidStateTransitionError,
  NotFoundError,
  PermissionDeniedError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { htmlToSnippet } from "@/lib/mentions";
import { currentOrganizationId } from "@/lib/organization-context";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import {
  createStorageProvider,
  generateStorageKey,
  type StorageProvider,
} from "@/lib/storage";
import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import {
  assertUploadablePayload,
  getAttachmentRecord,
  readAttachmentContent,
} from "@/modules/attachments/attachment.service";
import type {
  AttachmentEntityType,
  AttachmentRecord,
  DirectFilePayload,
} from "@/modules/attachments/attachment.types";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import * as clientRepo from "@/modules/clients/client.repository";
import { notifyUsers } from "@/modules/notifications/notification.service";
import * as userRepo from "@/modules/users/user.repository";
import {
  assertStorageAvailable,
  invalidateStorageUsed,
} from "@/modules/subscriptions/subscription.storage";
import * as shareRepo from "./file-share.repository";
import type { FileShareSubmissionWithShare } from "./file-share.repository";
import { canManageFileShares, canReadFileShares } from "./file-share.permissions";
import {
  assignSubmissionSchema,
  changeSharePasswordSchema,
  createShareSchema,
  createSubmissionSchema,
  listSharesQuerySchema,
  listSubmissionsQuerySchema,
  MAX_SUBMISSION_FILES,
  unlockShareSchema,
  updateShareSchema,
} from "./file-share.schema";
import type {
  FileShare,
  FileShareFile,
  FileShareRecord,
  FileShareSubmission,
  FileShareType,
  FileShareWithFiles,
  PaginatedShares,
  PaginatedSubmissions,
  PublicShareFile,
  PublicShareView,
  ShareAccess,
  SubmissionShare,
  SubmissionWithFiles,
} from "./file-share.types";

/**
 * Condivisioni file esterne — logica di dominio della console interna.
 *
 * Nessuna query Prisma qui: i dati passano dal repository del modulo e, per i
 * file della share, da quello degli allegati. La password vive solo come hash
 * bcrypt: non compare mai nei valori di ritorno, nei log o nell'audit.
 */

/**
 * Byte del token del link pubblico: 24 → 32 caratteri base64url, come il
 * `publicToken` delle proposte call. Il token non è il segreto (la password
 * obbligatoria lo è), ma deve restare non indovinabile.
 */
const PUBLIC_TOKEN_BYTES = 24;

/**
 * `entityType` delle righe Attachment che appartengono a una condivisione:
 * minuscolo, come tutta `ATTACHMENT_ENTITY_TYPES`, di cui ora fa parte (il
 * tipo lo verifica il compilatore, niente cast). Resta una costante sola
 * perché il valore non si ripeta a mano su ogni chiamata al repository.
 */
const SHARE_ENTITY_TYPE: AttachmentEntityType = "file_share";

/**
 * `entityType` delle entry di audit: il nome del modello Prisma, come ogni
 * altra entità del registro (`Client`, `ApiToken`, `EmailAccount`). NON è lo
 * stesso valore dell'entityType degli allegati qui sopra: quello segue la
 * convenzione minuscola del modulo attachments, questo quella dell'audit — i
 * valori minuscoli lì dentro sono nomi storici che `AUDIT_ENTITY_ALIASES` deve
 * compensare, non un modello da imitare.
 */
const AUDIT_ENTITY_TYPE = "FileShare";

/**
 * `entityType` di audit degli invii ricevuti: entità a sé (il modello
 * `FileShareSubmission`), non la share. Un invio assegnato o cestinato è un
 * gesto sull'inbox: il filtro per entità del registro deve poterlo separare
 * dalle modifiche al link.
 */
const AUDIT_SUBMISSION_ENTITY_TYPE = "FileShareSubmission";

/**
 * Riga esposta fuori dal service: la riga del repository meno l'hash della
 * password. È l'UNICO punto in cui una share attraversa il confine del modulo,
 * e il tipo di ritorno (`Omit<T, "passwordHash">`) rende l'omissione
 * obbligatoria anche per chi aggiungerà funzioni qui domani.
 */
function toRecord<T extends { passwordHash: string }>(row: T): Omit<T, "passwordHash"> {
  const record: Partial<T> = { ...row };
  delete record.passwordHash;
  return record as Omit<T, "passwordHash">;
}

/**
 * Snapshot della share per l'audit: una PROIEZIONE esplicita dei soli campi
 * che descrivono la condivisione, mai la riga intera (stessa linea di
 * `ApiTokenData`, "mai il tokenHash né il token in chiaro").
 *
 * Fuori restano l'hash della password e il token del link: `audit:read` è
 * assegnabile anche a chi non ha accesso alle condivisioni, e il registro non
 * deve diventare il posto da cui raccoglierne le credenziali. Quale share sia
 * lo dice già l'`entityId` dell'entry.
 */
function auditSnapshot(share: FileShare) {
  return {
    type: share.type,
    title: share.title,
    description: share.description,
    clientId: share.clientId,
    expiresAt: share.expiresAt,
    revokedAt: share.revokedAt,
  };
}

/**
 * Proiezione di una riga Attachment per la console: i soli campi che servono a
 * elencare un file e a offrirne il download. `storageKey`, `storageBackend` e
 * `uploadedById` restano dentro il modulo.
 */
function toShareFile(file: AttachmentRecord): FileShareFile {
  return {
    id: file.id,
    fileName: file.fileName,
    fileSize: file.fileSize,
    mimeType: file.mimeType,
    createdAt: file.createdAt,
  };
}

/**
 * Share esistente e non cestinata; altrimenti non esiste per il chiamante.
 * Ritorna la riga COMPLETA (hash incluso): è uso interno: chi la restituisce
 * al chiamante la fa passare da `toRecord`.
 */
async function requireShare(id: string): Promise<FileShare> {
  const share = await shareRepo.findShareById(id);
  if (!share) throw new NotFoundError("Condivisione non trovata");
  return share;
}

/**
 * Invii arrivati su una share, con la stessa regola del badge della lista
 * (completati e non cestinati): si riusa `listSubmissions` invece di un
 * contatore a parte proprio perché i due numeri non possano divergere.
 */
async function countSubmissions(shareId: string): Promise<number> {
  const { total } = await shareRepo.listSubmissions({
    status: "all",
    shareId,
    page: 1,
    pageSize: 1,
  });
  return total;
}

// --- Admin: condivisioni ---------------------------------------------------

export async function listShares(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedShares> {
  requirePermission(canReadFileShares(actor));
  const parsed = listSharesQuerySchema.parse(query ?? {});
  const { items, total } = await shareRepo.listShares(parsed);
  return {
    items: items.map(toRecord),
    total,
    page: parsed.page,
    pageSize: parsed.pageSize,
  };
}

/**
 * Dettaglio di una condivisione: la riga, i suoi file e quanti invii sono
 * arrivati. I file sono righe Attachment `entityType: "file_share"` lette dal
 * repository degli allegati — la relazione è polimorfica, non c'è una FK da
 * seguire dalla share.
 */
export async function getShare(
  actor: AuthUser,
  id: string,
): Promise<FileShareWithFiles> {
  requirePermission(canReadFileShares(actor));
  const share = await requireShare(id);
  const [attachments, submissionCount] = await Promise.all([
    attachmentRepo.listForEntity(SHARE_ENTITY_TYPE, id),
    countSubmissions(id),
  ]);
  return {
    ...toRecord(share),
    files: attachments.map(toShareFile),
    submissionCount,
  };
}

export async function createShare(
  actor: AuthUser,
  input: unknown,
): Promise<FileShareRecord> {
  requirePermission(canManageFileShares(actor));
  const data = createShareSchema.parse(input);

  const share = await shareRepo.createShare({
    type: data.type,
    title: data.title,
    description: data.description ?? null,
    publicToken: crypto.randomBytes(PUBLIC_TOKEN_BYTES).toString("base64url"),
    passwordHash: await hashPassword(data.password),
    clientId: data.clientId ?? null,
    expiresAt: data.expiresAt ?? null,
    createdById: actor.id,
  });

  await writeAuditLog({
    ...auditActor(actor),
    action: "file_share.created",
    entityType: AUDIT_ENTITY_TYPE,
    entityId: share.id,
    after: auditSnapshot(share),
  });
  return toRecord(share);
}

/**
 * Condivide via link un file già in archivio (sezione File): crea una share di
 * tipo invio con una COPIA del file. Copia e non riferimento: la share resta
 * autosufficiente (il download pubblico controlla che l'allegato sia suo) e
 * spostare o eliminare l'originale non rompe un link già mandato.
 *
 * Tipo e cliente non si scelgono: invio, intestato al cliente del file.
 * Se la copia fallisce la share appena nata si elimina, per non lasciare un
 * link vuoto in console.
 */
export async function createShareFromFile(
  actor: AuthUser,
  attachmentId: string,
  input: unknown,
): Promise<FileShareRecord> {
  requirePermission(canManageFileShares(actor));
  // Controlla anche che l'attore possa vedere il file: non si condivide ciò che non si legge.
  const source = await getAttachmentRecord(actor, attachmentId);
  const share = await createShare(actor, {
    ...(input as Record<string, unknown>),
    type: "download",
    clientId: source.clientId ?? undefined,
  });
  try {
    const data = await readAttachmentContent(source);
    await addFileToShare(actor, share.id, {
      fileName: source.fileName,
      mimeType: source.mimeType,
      size: data.byteLength,
      data,
    });
  } catch (error) {
    await deleteShare(actor, share.id);
    throw error;
  }
  return share;
}

/**
 * Modifica dei campi editabili. La password ha un verbo a parte
 * (changeSharePassword): cambiarla ha una conseguenza in più — invalida i
 * cookie di sblocco già emessi — e non è una modifica come le altre.
 */
export async function updateShare(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<FileShareRecord> {
  requirePermission(canManageFileShares(actor));
  const before = await requireShare(id);
  const data = updateShareSchema.parse(input);
  const after = await shareRepo.updateShare(id, data);

  await writeAuditLog({
    ...auditActor(actor),
    action: "file_share.updated",
    entityType: AUDIT_ENTITY_TYPE,
    entityId: id,
    before: auditSnapshot(before),
    after: auditSnapshot(after),
  });
  return toRecord(after);
}

/**
 * Reimposta la password del link. `updateSharePassword` rinnova anche
 * `passwordUpdatedAt`, il timbro che fa parte del cookie firmato di sblocco:
 * chi aveva già sbloccato la share deve ridigitare la nuova password.
 *
 * L'audit registra solo CHE è cambiata: né la password né il suo hash (vecchio
 * o nuovo) finiscono nel payload.
 */
export async function changeSharePassword(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<void> {
  requirePermission(canManageFileShares(actor));
  await requireShare(id);
  const { password } = changeSharePasswordSchema.parse(input);
  await shareRepo.updateSharePassword(id, await hashPassword(password));

  await writeAuditLog({
    ...auditActor(actor),
    action: "file_share.password_changed",
    entityType: AUDIT_ENTITY_TYPE,
    entityId: id,
  });
}

/** Chiude il link senza toccare i file: `restoreShare` lo riapre com'era. */
export async function revokeShare(
  actor: AuthUser,
  id: string,
): Promise<FileShareRecord> {
  return setRevoked(actor, id, new Date());
}

export async function restoreShare(
  actor: AuthUser,
  id: string,
): Promise<FileShareRecord> {
  return setRevoked(actor, id, null);
}

/**
 * Revoca e riattivazione sono lo stesso gesto con segno opposto (un solo campo
 * acceso o spento): tenerle in una funzione sola evita che le due strade
 * divergano su permessi, NotFound o audit.
 */
async function setRevoked(
  actor: AuthUser,
  id: string,
  revokedAt: Date | null,
): Promise<FileShareRecord> {
  requirePermission(canManageFileShares(actor));
  const before = await requireShare(id);
  const after = await shareRepo.setShareRevoked(id, revokedAt);

  await writeAuditLog({
    ...auditActor(actor),
    action: revokedAt ? "file_share.revoked" : "file_share.restored",
    entityType: AUDIT_ENTITY_TYPE,
    entityId: id,
    before: { revokedAt: before.revokedAt },
    after: { revokedAt: after.revokedAt },
  });
  return toRecord(after);
}

/**
 * Cestina la condivisione e con essa i file che il link METTEVA A
 * DISPOSIZIONE: lasciarli attivi li terrebbe visibili nella vista documentale,
 * orfani di una share che non esiste più. Solo soft delete del DB — la
 * cancellazione dei byte dallo storage non passa da qui.
 *
 * Solo sulle share di tipo "download", però. Su una richiesta file (upload) le
 * righe Attachment `file_share` della share sono quelle RICEVUTE da fuori:
 * appartengono ai loro invii, che restano gestibili nell'inbox anche a link
 * cestinato (vedi `requireSubmission`) e hanno già il loro verbo per buttarli
 * (`deleteSubmission`). Cestinarle qui svuoterebbe in silenzio le righe
 * dell'inbox, senza nessun modo di recuperarle dalla UI — il contrario di
 * quello che la console promette a chi elimina un link. Una share "upload" non
 * dovrebbe comunque avere file propri: `addFileToShare` li rifiuta.
 *
 * Prima i file, poi la share: se un allegato non si cestina, la share resta e
 * l'operazione si può ripetere; all'inverso resterebbero file attivi senza più
 * un posto da cui gestirli.
 */
export async function deleteShare(actor: AuthUser, id: string): Promise<void> {
  requirePermission(canManageFileShares(actor));
  const share = await requireShare(id);

  const files =
    share.type === "download"
      ? await attachmentRepo.listForEntity(SHARE_ENTITY_TYPE, id)
      : [];
  for (const file of files) {
    await attachmentRepo.softDelete(file.id);
  }
  await shareRepo.softDeleteShare(id);
  invalidateStorageUsed(await currentOrganizationId());

  await writeAuditLog({
    ...auditActor(actor),
    action: "file_share.deleted",
    entityType: AUDIT_ENTITY_TYPE,
    entityId: id,
    before: auditSnapshot(share),
    after: { fileCount: files.length },
  });
}

// --- Admin: file della condivisione e inbox "Ricevuti" ---------------------

/**
 * Finestra oltre la quale una bozza di invio mai confermata è spazzatura: chi
 * apre il link, carica qualcosa e se ne va non lascia un dato da conservare.
 */
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Carica i byte e crea la riga Attachment di una condivisione. Passaggio
 * unico per i file che entrano in una share, da qualunque lato: la console
 * (addFileToShare) e — nel task pubblico — l'esterno che risponde a una
 * richiesta. Un solo posto significa una sola pipeline di validazione.
 *
 * `clientId` arriva dalla share e va passato a mano: `resolveClientId` non ha
 * un case "file_share", quindi senza questo i file finirebbero sotto
 * `file_share/` invece che nella cartella del cliente.
 */
async function storeShareFile(
  share: FileShare,
  file: DirectFilePayload,
  uploadedById: string | null,
): Promise<AttachmentRecord> {
  const verified = assertUploadablePayload(file);
  const organizationId = await currentOrganizationId();
  // Chi carica dal link pubblico (uploadedById null) non vede i numeri dell'azienda.
  await assertStorageAvailable(organizationId, verified.size, uploadedById === null ? "external" : "member");
  const provider = createStorageProvider();
  const key = generateStorageKey(
    organizationId,
    SHARE_ENTITY_TYPE,
    file.fileName,
    share.clientId ?? undefined,
  );
  // Prima i byte, poi la riga: una riga che punta al vuoto si presenta
  // all'utente come un file scaricabile che non c'è.
  await provider.put(key, verified.data, verified.mimeType);

  const record = await attachmentRepo.create({
    entityType: SHARE_ENTITY_TYPE,
    entityId: share.id,
    fileName: file.fileName,
    storageBackend: provider.backend,
    storageKey: key,
    fileSize: verified.size,
    mimeType: verified.mimeType,
    uploadedById,
    clientId: share.clientId,
  });
  invalidateStorageUsed(organizationId);
  return record;
}

/**
 * Cancella i byte dallo storage senza poter far fallire l'operazione che l'ha
 * chiesta (stessa scelta di `attachment.service.deleteAttachment`): la verità
 * è la riga in DB, un oggetto rimasto sul bucket è spazzatura recuperabile,
 * mentre un'eccezione qui lascerebbe il file ancora elencato nella console.
 * Il provider si costruisce una volta sola e un errore su un file non ferma
 * gli altri.
 */
async function deleteStoredBytes(records: AttachmentRecord[]): Promise<void> {
  if (records.length === 0) return;
  let provider: StorageProvider;
  try {
    provider = createStorageProvider();
  } catch (error) {
    console.error("[file-shares] storage non configurato:", error);
    return;
  }
  for (const record of records) {
    try {
      await provider.delete(record.storageKey);
    } catch (error) {
      console.error("[file-shares] cancellazione dallo storage fallita:", error);
    }
  }
}

/**
 * File di PIÙ condivisioni, indicizzati per share: una query sola per l'intera
 * pagina della console invece di un `getShare` per riga (che ne farebbe due a
 * testa). Serve al tab "Invio", che mostra quanti file ha ogni link e li fa
 * gestire senza passare da un dettaglio.
 *
 * Da chiamare solo con share di tipo "download": su una richiesta file le
 * righe Attachment della share sono quelle RICEVUTE dagli esterni (stessi
 * `entityType`/`entityId`, come già per `getShare`), e comparirebbero qui come
 * se fossero file da scaricare.
 */
export async function listFilesByShares(
  actor: AuthUser,
  shareIds: string[],
): Promise<Record<string, FileShareFile[]>> {
  requirePermission(canReadFileShares(actor));
  const files = await attachmentRepo.listForEntities(SHARE_ENTITY_TYPE, shareIds);

  const byShare: Record<string, FileShareFile[]> = {};
  for (const file of files) {
    if (!file.entityId) continue;
    (byShare[file.entityId] ??= []).push(toShareFile(file));
  }
  return byShare;
}

/**
 * File della condivisione visibili all'esterno, aggiunti dalla console. Solo
 * per le share di tipo "download": su una richiesta file (upload) i file
 * viaggiano nell'altro senso e finirebbero scaricabili da chi deve solo
 * caricare.
 */
export async function addFileToShare(
  actor: AuthUser,
  shareId: string,
  file: DirectFilePayload,
): Promise<FileShareFile> {
  requirePermission(canManageFileShares(actor));
  const share = await requireShare(shareId);
  if (share.type !== "download") {
    throw new InvalidStateTransitionError(
      "Solo le condivisioni di tipo invio possono contenere file",
    );
  }

  const record = await storeShareFile(share, file, actor.id);

  await writeAuditLog({
    ...auditActor(actor),
    action: "file_share.file_added",
    entityType: AUDIT_ENTITY_TYPE,
    entityId: shareId,
    // Il nome e la dimensione, mai il contenuto: l'audit è un registro di
    // gesti, non un archivio di file.
    after: {
      attachmentId: record.id,
      fileName: record.fileName,
      fileSize: record.fileSize,
    },
  });
  return toShareFile(record);
}

/**
 * Toglie un file dal link. L'appartenenza si verifica sulla riga Attachment
 * (tipo + entità): un id preso da un'altra share non deve diventare un modo
 * per cancellarne i file passando dalla propria.
 */
export async function removeFileFromShare(
  actor: AuthUser,
  shareId: string,
  attachmentId: string,
): Promise<void> {
  requirePermission(canManageFileShares(actor));
  await requireShare(shareId);

  const record = await attachmentRepo.findById(attachmentId);
  if (
    !record ||
    record.entityType !== SHARE_ENTITY_TYPE ||
    record.entityId !== shareId
  ) {
    throw new NotFoundError("File non trovato");
  }

  await deleteStoredBytes([record]);
  await attachmentRepo.softDelete(attachmentId);
  invalidateStorageUsed(await currentOrganizationId());

  await writeAuditLog({
    ...auditActor(actor),
    action: "file_share.file_removed",
    entityType: AUDIT_ENTITY_TYPE,
    entityId: shareId,
    before: { attachmentId, fileName: record.fileName },
  });
}

/**
 * Invio esistente e non cestinato, con la sua share.
 *
 * `findSubmissionById` NON filtra il soft delete della share (scelta del
 * repository): qui la semantica è che un invio RESTA GESTIBILE anche se la
 * condivisione da cui è arrivato è stata cestinata. I file ricevuti sono
 * lavoro vero già consegnato; chi elimina il link chiude la porta, non butta
 * quello che è già entrato. È anche la stessa regola della lista, che filtra
 * solo il soft delete dell'invio: dettaglio e inbox non possono divergere.
 */
async function requireSubmission(id: string): Promise<FileShareSubmissionWithShare> {
  const submission = await shareRepo.findSubmissionById(id);
  if (!submission) throw new NotFoundError("Invio non trovato");
  return submission;
}

/**
 * Compone la riga dell'inbox a partire da dati GIÀ risolti: i file arrivano
 * indicizzati per id e i nomi cliente da una mappa, così la stessa funzione
 * serve la lista (risolta in blocco) e il singolo invio senza cambiare forma.
 *
 * L'ordine dei file è quello di `attachmentIds`, cioè quello di caricamento;
 * gli id senza riga corrispondente (file cestinati) semplicemente spariscono.
 */
function toSubmissionView(
  submission: FileShareSubmission,
  share: SubmissionShare,
  fileById: Map<string, AttachmentRecord>,
  clientNames: Map<string, string>,
): SubmissionWithFiles {
  return {
    id: submission.id,
    shareId: submission.shareId,
    uploaderName: submission.uploaderName,
    message: submission.message,
    clientId: submission.clientId,
    clientName: submission.clientId
      ? clientNames.get(submission.clientId)
      : undefined,
    completedAt: submission.completedAt,
    reviewedAt: submission.reviewedAt,
    reviewedById: submission.reviewedById,
    createdAt: submission.createdAt,
    share: {
      id: share.id,
      title: share.title,
      type: share.type,
      clientId: share.clientId,
    },
    files: submission.attachmentIds.flatMap((id) => {
      const file = fileById.get(id);
      return file
        ? [
            {
              id: file.id,
              fileName: file.fileName,
              fileSize: file.fileSize,
              mimeType: file.mimeType,
            },
          ]
        : [];
    }),
  };
}

/** Vista di UN invio: due query fisse (i suoi file, il suo cliente). */
async function buildSubmissionView(
  submission: FileShareSubmission,
  share: SubmissionShare,
): Promise<SubmissionWithFiles> {
  const [files, clientNames] = await Promise.all([
    attachmentRepo.findByIds(submission.attachmentIds),
    clientRepo.namesByIds(submission.clientId ? [submission.clientId] : []),
  ]);
  return toSubmissionView(
    submission,
    share,
    new Map(files.map((f) => [f.id, f])),
    clientNames,
  );
}

/**
 * Pulizia opportunistica delle bozze abbandonate. Non c'è uno scheduler in
 * questa app: il momento buono per farla è l'apertura dell'inbox, l'unica
 * pagina che guarda gli invii. Le righe Attachment delle bozze cancellate
 * vanno cestinate con i loro byte, altrimenti resterebbero elencate fra i
 * file della share come se qualcuno le avesse messe lì apposta.
 *
 * BEST-EFFORT: qualunque errore viene loggato e la lista si carica lo stesso —
 * un fallimento della manutenzione non deve impedire di leggere l'inbox.
 */
async function purgeStaleDrafts(): Promise<void> {
  try {
    const drafts = await shareRepo.deleteDraftSubmissionsOlderThan(
      new Date(Date.now() - DRAFT_TTL_MS),
    );
    const ids = [...new Set(drafts.flatMap((draft) => draft.attachmentIds))];
    if (ids.length === 0) return;

    const records = await attachmentRepo.findByIds(ids);
    await deleteStoredBytes(records);
    for (const record of records) {
      await attachmentRepo.softDelete(record.id);
    }
    invalidateStorageUsed(await currentOrganizationId());
  } catch (error) {
    console.error("[file-shares] pulizia delle bozze scadute fallita:", error);
  }
}

/**
 * Inbox "Ricevuti": gli invii completati, con i file già risolti. Il
 * repository restituisce gli allegati come array di id (FK libera), quindi la
 * risoluzione è un join applicativo — fatto in BLOCCO, una query per i file e
 * una per i nomi cliente, non una per riga.
 */
export async function listSubmissions(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedSubmissions> {
  requirePermission(canReadFileShares(actor));
  const parsed = listSubmissionsQuerySchema.parse(query ?? {});
  await purgeStaleDrafts();

  const { items, total } = await shareRepo.listSubmissions(parsed);
  const attachmentIds = [...new Set(items.flatMap((item) => item.attachmentIds))];
  const clientIds = [
    ...new Set(items.flatMap((item) => (item.clientId ? [item.clientId] : []))),
  ];
  const [files, clientNames] = await Promise.all([
    attachmentRepo.findByIds(attachmentIds),
    clientRepo.namesByIds(clientIds),
  ]);
  const fileById = new Map(files.map((file) => [file.id, file]));

  return {
    items: items.map((item) =>
      toSubmissionView(item, item.share, fileById, clientNames),
    ),
    total,
    page: parsed.page,
    pageSize: parsed.pageSize,
  };
}

/**
 * Presa in carico di un invio. `reviewed: false` lo rimette tra i nuovi:
 * l'inbox è una lista di lavoro, non un registro di eventi, quindi il gesto
 * deve essere reversibile e non finisce nell'audit.
 */
export async function markSubmissionReviewed(
  actor: AuthUser,
  id: string,
  reviewed: boolean,
): Promise<SubmissionWithFiles> {
  requirePermission(canManageFileShares(actor));
  const submission = await requireSubmission(id);
  const updated = await shareRepo.setSubmissionReviewed(id, {
    reviewedAt: reviewed ? new Date() : null,
    reviewedById: reviewed ? actor.id : null,
  });
  return buildSubmissionView(updated, submission.share);
}

/**
 * Assegna a un cliente un invio arrivato da una condivisione generica, e con
 * esso i file ricevuti: `entityType`, `entityId` e `clientId` degli allegati
 * cambiano INSIEME, o i file resterebbero elencati fra quelli della share
 * (dove nessuno li cerca) invece che nella cartella del cliente.
 *
 * Solo su invii completati: una bozza può ancora ricevere file, e spostare a
 * metà quello che è già arrivato lascerebbe l'invio diviso in due posti.
 *
 * E solo UNA volta: l'assegnazione è a senso unico, perché sposta i file nella
 * cartella del cliente e non esiste un verbo che li riporti indietro. Senza
 * questo controllo un dialog vecchio, due sessioni in parallelo o una chiamata
 * diretta potrebbero ri-assegnare in silenzio un invio già intestato, portando
 * i file via dal primo cliente senza che nessuno se ne accorga.
 *
 * ORDINE: prima i file, poi il `clientId` dell'invio. Le due scritture non
 * stanno in una transazione, e il controllo qui sopra rifiuta un invio già
 * intestato: se si marcasse prima l'invio, un guasto tra le due lascerebbe uno
 * stato irreparabile (assegnato ma con i file ancora appesi alla share, e il
 * secondo tentativo respinto). In quest'ordine un guasto lascia l'invio NON
 * assegnato — quindi ritentabile — e rifare lo spostamento dei file è
 * idempotente: `setEntityForIds` riscrive gli stessi tre campi.
 */
export async function assignSubmissionToClient(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<SubmissionWithFiles> {
  requirePermission(canManageFileShares(actor));
  const submission = await requireSubmission(id);
  const { clientId } = assignSubmissionSchema.parse(input);
  if (!submission.completedAt) {
    throw new InvalidStateTransitionError("L'invio non è ancora stato completato");
  }
  if (submission.clientId) {
    throw new InvalidStateTransitionError("L'invio è già assegnato a un cliente");
  }
  if (!(await clientRepo.exists(clientId))) {
    throw new NotFoundError("Cliente non trovato");
  }

  await attachmentRepo.setEntityForIds(submission.attachmentIds, {
    entityType: "client",
    entityId: clientId,
    clientId,
  });
  const updated = await shareRepo.assignSubmissionClient(id, clientId);

  await writeAuditLog({
    ...auditActor(actor),
    action: "file_share.submission_assigned",
    entityType: AUDIT_SUBMISSION_ENTITY_TYPE,
    entityId: id,
    before: { clientId: submission.clientId },
    after: { clientId, fileCount: submission.attachmentIds.length },
  });
  return buildSubmissionView(updated, submission.share);
}

/**
 * Cestina un invio e i file che portava, byte compresi: a differenza dei file
 * di una share (che restano recuperabili finché la share esiste) qui è un
 * rifiuto esplicito di quanto ricevuto.
 *
 * Prima i file, poi l'invio: se un allegato non si cestina, l'invio resta e
 * l'operazione si può ripetere.
 */
export async function deleteSubmission(actor: AuthUser, id: string): Promise<void> {
  requirePermission(canManageFileShares(actor));
  const submission = await requireSubmission(id);

  const records = await attachmentRepo.findByIds(submission.attachmentIds);
  await deleteStoredBytes(records);
  for (const record of records) {
    await attachmentRepo.softDelete(record.id);
  }
  await shareRepo.softDeleteSubmission(id);
  invalidateStorageUsed(await currentOrganizationId());

  await writeAuditLog({
    ...auditActor(actor),
    action: "file_share.submission_deleted",
    entityType: AUDIT_SUBMISSION_ENTITY_TYPE,
    entityId: id,
    before: {
      shareId: submission.shareId,
      uploaderName: submission.uploaderName,
      clientId: submission.clientId,
    },
    after: { fileCount: records.length },
  });
}

// --- Pubbliche (solo token, nessun actor) ----------------------------------

/**
 * Nessuna funzione di questa sezione riceve un `AuthUser`: dall'altra parte
 * c'è un esterno senza account, e la sua unica credenziale è il token nel link
 * più la password che ha digitato. L'autorizzazione è quindi tutta qui:
 *
 *  - il token deve corrispondere a una share viva (non cestinata, non
 *    revocata, non scaduta) — `requireActiveShareByToken`;
 *  - dopo lo sblocco, ogni richiesta ripresenta la prova di sblocco
 *    (`ShareAccess`: id + timbro della password), che viene ri-validata contro
 *    la riga in DB a OGNI chiamata: il parametro è obbligatorio, quindi il
 *    controllo non si può dimenticare;
 *  - i messaggi d'errore non distinguono mai un token esistente da uno
 *    inventato, e nessun valore di ritorno porta fuori `passwordHash`,
 *    `publicToken`, `storageKey` o il cliente della share.
 */

/** Inbox interna degli invii: destinazione del link nella notifica. */
const INBOX_PATH = "/dashboard/condivisioni?tab=ricevuti";

/**
 * Un solo messaggio per tutti i modi in cui uno sblocco può fallire (password
 * errata, token inventato, link revocato o scaduto): un testo diverso per il
 * token inesistente sarebbe un oracolo per scoprire quali link esistono.
 */
const UNLOCK_ERROR = "Password non corretta";

/**
 * Hash fittizio contro cui confrontare quando la share non c'è (pattern di
 * `user.service.login`): senza, il ramo "token inesistente" tornerebbe senza
 * pagare il costo di bcrypt e il tempo di risposta direbbe da solo quali
 * token esistono. Calcolato una volta sola e riusato.
 */
let dummyHashPromise: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(`dummy:${Math.random()}:${Date.now()}`);
  }
  return dummyHashPromise;
}

/** Link scaduto: la scadenza è un istante, non un giorno. */
function isExpired(share: FileShare): boolean {
  return share.expiresAt !== null && share.expiresAt.getTime() <= Date.now();
}

/** La condivisione del link; con le condivisioni spente dall'azienda il link non esiste più. */
async function findLiveShareByToken(token: string) {
  if (await isModuleDisabledForOrganization("file_shares")) return null;
  return shareRepo.findShareByToken(token);
}

/**
 * Share viva dietro un token, con i controlli nell'ordine in cui contano.
 *
 * `opts.type` serve alle funzioni che valgono per un solo verso del flusso: il
 * tipo sbagliato esce come NotFound, non come "tipo sbagliato", perché
 * l'esterno non deve poter dedurre che dietro quel token c'è una richiesta
 * file invece di un invio.
 *
 * `opts.unlocked` è la prova di sblocco e va passata da TUTTE le funzioni
 * post-password: verifica che il cookie sia di questa share (un cookie di
 * un'altra non vale qui) e che sia stato emesso con la password corrente (un
 * cambio password uccide i cookie in giro, che altrimenti resterebbero buoni
 * fino alla loro scadenza naturale).
 */
async function requireActiveShareByToken(
  token: string,
  opts: { type?: FileShareType; unlocked?: ShareAccess } = {},
): Promise<FileShare> {
  const share = await findLiveShareByToken(token);
  if (!share) throw new NotFoundError("Condivisione non trovata");
  if (share.revokedAt) throw new InvalidStateTransitionError("Link disattivato");
  if (isExpired(share)) throw new InvalidStateTransitionError("Link scaduto");
  if (opts.type && share.type !== opts.type) {
    throw new NotFoundError("Condivisione non trovata");
  }
  if (opts.unlocked) {
    const stessaShare = opts.unlocked.shareId === share.id;
    const stessaPassword =
      opts.unlocked.pw === share.passwordUpdatedAt.getTime();
    if (!stessaShare || !stessaPassword) {
      throw new PermissionDeniedError("Sblocco non valido");
    }
  }
  return share;
}

/**
 * Cosa vede chi apre il link PRIMA di digitare la password: titolo,
 * descrizione, tipo e stato. Mai la lista file (è tutto il contenuto della
 * share) e mai il cliente, nemmeno il nome — il destinatario del link non è
 * per forza il cliente a cui la share è intestata.
 *
 * Revocata e scaduta NON lanciano: sono stati da mostrare come Esito. Lancia
 * solo il token che non corrisponde a nulla.
 */
export async function getPublicShare(token: string): Promise<PublicShareView> {
  const share = await findLiveShareByToken(token);
  if (!share) throw new NotFoundError("Condivisione non trovata");
  return {
    title: share.title,
    description: share.description,
    type: share.type,
    state: share.revokedAt ? "revoked" : isExpired(share) ? "expired" : "ok",
  };
}

/**
 * Sblocco con password. Ritorna i tre dati che servono al cookie firmato:
 * quale share, con quale timbro di password (così un cambio password lo
 * invalida) e fino a quando vale il link (per non emettere un cookie che
 * sopravvive alla scadenza della condivisione).
 *
 * TIMING-SAFE: se il token non esiste — o la share è revocata/scaduta — il
 * confronto bcrypt si fa comunque contro un hash fittizio e l'errore è lo
 * stesso della password sbagliata. Chi prova password a raffica non impara
 * nulla su quali link esistano.
 */
export async function unlockShare(
  token: string,
  input: unknown,
): Promise<{ shareId: string; passwordUpdatedAt: Date; expiresAt: Date | null }> {
  const { password } = unlockShareSchema.parse(input);
  const share = await findLiveShareByToken(token);

  if (!share || share.revokedAt || isExpired(share)) {
    await verifyPassword(password, await dummyHash());
    throw new UnauthorizedError(UNLOCK_ERROR);
  }
  if (!(await verifyPassword(password, share.passwordHash))) {
    throw new UnauthorizedError(UNLOCK_ERROR);
  }
  return {
    shareId: share.id,
    passwordUpdatedAt: share.passwordUpdatedAt,
    expiresAt: share.expiresAt,
  };
}

/** Proiezione di un file per il link pubblico: nessun dato di storage. */
function toPublicFile(file: AttachmentRecord): PublicShareFile {
  return {
    id: file.id,
    fileName: file.fileName,
    fileSize: file.fileSize,
    mimeType: file.mimeType,
  };
}

/**
 * File scaricabili dal link, solo per le share di tipo "download": su una
 * richiesta file gli allegati sono quelli RICEVUTI da altri esterni, e
 * elencarli qui li renderebbe scaricabili da chiunque abbia il link.
 */
export async function getShareFilesPublic(
  token: string,
  unlocked: ShareAccess,
): Promise<PublicShareFile[]> {
  const share = await requireActiveShareByToken(token, {
    type: "download",
    unlocked,
  });
  const files = await attachmentRepo.listForEntity(SHARE_ENTITY_TYPE, share.id);
  return files.map(toPublicFile);
}

/**
 * Byte di un file del link. L'appartenenza si verifica sulla riga Attachment
 * (tipo + entità): l'id di un allegato di un'altra share — o di un'altra
 * entità qualsiasi — non deve diventare un modo per leggerlo passando da qui.
 *
 * Ritorna la proiezione pubblica del file, non la riga: il chiamante ne ha
 * bisogno per gli header del download (nome, tipo, dimensione) e non deve
 * poter far trapelare la chiave di storage.
 */
export async function getShareFileForDownloadPublic(
  token: string,
  unlocked: ShareAccess,
  attachmentId: string,
): Promise<{ file: PublicShareFile; data: Buffer }> {
  const share = await requireActiveShareByToken(token, {
    type: "download",
    unlocked,
  });
  const record = await attachmentRepo.findById(attachmentId);
  if (
    !record ||
    record.entityType !== SHARE_ENTITY_TYPE ||
    record.entityId !== share.id
  ) {
    throw new NotFoundError("File non trovato");
  }
  return { file: toPublicFile(record), data: await readAttachmentContent(record) };
}

/**
 * Apre un invio su una richiesta file. È una bozza: esiste per raccogliere i
 * file uno alla volta e non compare in nessuna lista finché non viene
 * completata (e se non lo sarà mai, la pulizia dell'inbox la porta via).
 *
 * Il `clientId` si eredita dalla share alla nascita, così i file caricati
 * finiscono subito nella cartella del cliente giusto.
 */
export async function createSubmissionPublic(
  token: string,
  unlocked: ShareAccess,
  input: unknown,
): Promise<{ submissionId: string }> {
  const share = await requireActiveShareByToken(token, {
    type: "upload",
    unlocked,
  });
  const data = createSubmissionSchema.parse(input);

  const submission = await shareRepo.createSubmission({
    shareId: share.id,
    uploaderName: data.uploaderName,
    message: data.message ?? null,
    clientId: share.clientId,
  });
  // Solo l'id: è l'unico dato che serve ai passi successivi, e tutto il resto
  // della riga è roba nostra.
  return { submissionId: submission.id };
}

/**
 * Invio aperto (bozza) appartenente a QUESTA share. Un id di invio preso
 * altrove non esiste per questo link, e uno già completato è chiuso: senza
 * questo controllo si potrebbero aggiungere file a un invio che qualcuno in
 * console sta già lavorando.
 */
async function requireOpenSubmission(
  share: FileShare,
  submissionId: string,
): Promise<FileShareSubmission> {
  const submission = await shareRepo.findSubmissionById(submissionId);
  if (!submission || submission.shareId !== share.id) {
    throw new NotFoundError("Invio non trovato");
  }
  if (submission.completedAt) {
    throw new InvalidStateTransitionError("L'invio è già stato completato");
  }
  return submission;
}

/**
 * Aggiunge un file a un invio in corso. Stessa pipeline dell'upload interno
 * (`storeShareFile`: validazione del payload → storage → riga Attachment):
 * l'esterno non può avere controlli più deboli di chi carica dalla console.
 * L'unica differenza è `uploadedById: null` — nessun utente interno l'ha
 * caricato.
 */
export async function addFileToSubmissionPublic(
  token: string,
  unlocked: ShareAccess,
  submissionId: string,
  file: DirectFilePayload,
): Promise<{ attachmentId: string; fileName: string; fileSize: number }> {
  const share = await requireActiveShareByToken(token, {
    type: "upload",
    unlocked,
  });
  const submission = await requireOpenSubmission(share, submissionId);
  // Il tetto si controlla PRIMA dello storage: i byte di un file di troppo
  // resterebbero sul bucket senza nessuna riga che li citi.
  if (submission.attachmentIds.length >= MAX_SUBMISSION_FILES) {
    throw new ValidationError(`Massimo ${MAX_SUBMISSION_FILES} file per invio`);
  }

  const record = await storeShareFile(share, file, null);
  await shareRepo.pushSubmissionAttachmentId(submissionId, record.id);

  // Nome e dimensione, mai la riga intera: fuori non deve uscire lo storageKey.
  return {
    attachmentId: record.id,
    fileName: record.fileName,
    fileSize: record.fileSize,
  };
}

/**
 * Avvisa in campanella gli utenti interni attivi che sono arrivati dei file.
 *
 * BEST-EFFORT: l'invio è già completo e i file sono già in DB quando questa
 * parte; un guasto della campanella non deve far credere all'esterno che il
 * caricamento sia fallito (e riprovare significherebbe caricare tutto due
 * volte). `notifyUsers` di suo non lancia mai — il try/catch copre anche la
 * lettura degli utenti e protegge da un domani in cui lo facesse.
 *
 * Nessun `opts.actorId`: chi emette è un esterno senza account, e passarne uno
 * escluderebbe silenziosamente quell'utente dai destinatari.
 */
async function notifySubmissionReceived(
  share: FileShare,
  submission: FileShareSubmission,
  fileCount: number,
): Promise<void> {
  try {
    const users = await userRepo.listUsers();
    const recipientUserIds = users.filter((u) => u.isActive).map((u) => u.id);
    if (recipientUserIds.length === 0) return;

    await notifyUsers({
      type: "file_share_submission_received",
      submissionId: submission.id,
      shareId: share.id,
      shareTitle: share.title,
      uploaderName: submission.uploaderName,
      fileCount,
      // Testo scritto da un esterno: normalizzato e troncato come gli altri
      // estratti in campanella (stesso helper dei commenti).
      snippet: submission.message ? htmlToSnippet(submission.message) : null,
      inboxUrl: appUrl(INBOX_PATH),
      recipientUserIds,
    });
  } catch (error) {
    console.error("[file-shares] notifica dell'invio ricevuto fallita:", error);
  }
}

/**
 * Chiude l'invio: da qui in poi è una riga dell'inbox "Ricevuti" e non accetta
 * altri file. Un invio senza file non si completa — sarebbe una riga vuota
 * nell'inbox e una notifica per niente.
 *
 * Se la share è intestata a un cliente, i file ricevuti ci passano sotto
 * subito (stesso meccanismo dell'assegnazione manuale: `entityType`,
 * `entityId` e `clientId` cambiano insieme). Sulle share generiche restano
 * appesi alla condivisione finché l'inbox non li assegna.
 *
 * Notifica e audit sono best-effort e vengono DOPO: i file sono già arrivati,
 * nessun guasto a valle deve trasformarli in un errore per chi ha caricato.
 */
export async function finalizeSubmissionPublic(
  token: string,
  unlocked: ShareAccess,
  submissionId: string,
): Promise<{ fileCount: number }> {
  const share = await requireActiveShareByToken(token, {
    type: "upload",
    unlocked,
  });
  const submission = await requireOpenSubmission(share, submissionId);
  const fileCount = submission.attachmentIds.length;
  if (fileCount === 0) {
    throw new ValidationError("Nessun file caricato");
  }

  await shareRepo.completeSubmission(submissionId, {
    clientId: share.clientId ?? undefined,
  });
  if (share.clientId) {
    await attachmentRepo.setEntityForIds(submission.attachmentIds, {
      entityType: "client",
      entityId: share.clientId,
      clientId: share.clientId,
    });
  }

  await notifySubmissionReceived(share, submission, fileCount);
  await writeAuditLog({
    // Nessun utente interno: l'autore è l'esterno, e di lui resta il nome
    // dichiarato. Il canale dice da dove è entrato.
    userId: null,
    channel: "public",
    action: "file_share.submission_received",
    entityType: AUDIT_SUBMISSION_ENTITY_TYPE,
    entityId: submissionId,
    after: {
      shareId: share.id,
      uploaderName: submission.uploaderName,
      clientId: share.clientId,
      fileCount,
    },
  });
  return { fileCount };
}
