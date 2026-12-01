import { ClientStatus } from "@/generated/prisma/client";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { formatBytes } from "@/lib/format-size";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { statusLabel } from "@/lib/status-badge";
import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import * as clientRepo from "./client.repository";
import { canManageClients, canReadClients } from "./client.permissions";
import {
  changeClientStatusSchema,
  CLIENT_LOGO_MIME_TYPES,
  createClientSchema,
  createContactSchema,
  listClientsQuerySchema,
  MAX_CLIENT_LOGO_BYTES,
  setClientLogoSchema,
  updateClientSchema,
  updateContactSchema,
} from "./client.schema";
import type {
  ClientLogo,
  ClientRecord,
  ClientWithContacts,
  ContactRecord,
  PaginatedClients,
} from "./client.types";

export type PaginatedClientsWithRevenues = PaginatedClients & { revenues: Record<string, number> };

export async function listClients(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedClients> {
  requirePermission(canReadClients(actor));
  return clientRepo.list(listClientsQuerySchema.parse(query ?? {}));
}

/**
 * Lista clienti con ricavi in un solo flusso ottimizzato.
 * Evita il round-trip sequenziale list → revenue.
 */
export async function listClientsWithRevenues(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedClientsWithRevenues> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  return clientRepo.listWithRevenues(listClientsQuerySchema.parse(query ?? {}));
}

/** Opzioni clienti (solo id+name) per le dropdown dei form. */
export async function listClientOptions(
  actor: AuthUser,
): Promise<{ id: string; name: string }[]> {
  requirePermission(canReadClients(actor));
  return clientRepo.listOptions();
}

export async function getClient(
  actor: AuthUser,
  id: string,
): Promise<ClientWithContacts> {
  requirePermission(canReadClients(actor));
  const client = await clientRepo.findById(id);
  if (!client) throw new NotFoundError("Cliente non trovato");
  return client;
}

export async function createClient(
  actor: AuthUser,
  input: unknown,
): Promise<ClientRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  const data = createClientSchema.parse(input);
  const client = await clientRepo.create(data, actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "client.created",
    entityType: "Client",
    entityId: client.id,
    after: client,
  });
  await recordTimelineEvent({
    entityType: "Client",
    entityId: client.id,
    clientId: client.id,
    type: "client_created",
    title: `Cliente creato: ${client.name}`,
    createdById: actor.id,
  });
  return client;
}

/** Traccia in timeline un cambio di stato cliente, se prima/dopo differiscono. */
async function recordClientStatusChange(
  actor: AuthUser,
  before: ClientRecord,
  after: ClientRecord,
): Promise<void> {
  if (before.status === after.status) return;
  await recordTimelineEvent({
    entityType: "Client",
    entityId: after.id,
    clientId: after.id,
    type: "client_status_changed",
    // Niente nome cliente nel titolo: la timeline è già sulla pagina di
    // *quel* cliente, ripeterlo su ogni riga (spesso la voce più frequente)
    // è puro rumore visivo.
    title: `Stato: ${statusLabel("client", before.status)} → ${statusLabel("client", after.status)}`,
    createdById: actor.id,
  });
}

export async function updateClient(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<ClientRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  const before = await clientRepo.findById(id);
  if (!before) throw new NotFoundError("Cliente non trovato");
  const { expectedUpdatedAt, ...data } = updateClientSchema.parse(input);
  const after = await clientRepo.update(id, data, actor.id, undefined, expectedUpdatedAt);
  await writeAuditLog({
    userId: actor.id,
    action: "client.updated",
    entityType: "Client",
    entityId: id,
    before,
    after,
  });
  if (before.status !== after.status) {
    await recordClientStatusChange(actor, before, after);
  } else {
    await recordTimelineEvent({
      entityType: "Client",
      entityId: id,
      clientId: id,
      type: "client_updated",
      title: `Cliente aggiornato: ${after.name}`,
      createdById: actor.id,
    });
  }
  return after;
}

/** Cambio di stato rapido (usato dal selettore in cima alla pagina cliente). */
export async function changeClientStatus(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<ClientRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  const before = await clientRepo.findById(id);
  if (!before) throw new NotFoundError("Cliente non trovato");
  const { status } = changeClientStatusSchema.parse(input);
  const after = await clientRepo.update(id, { status }, actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "client.updated",
    entityType: "Client",
    entityId: id,
    before: { name: before.name, status: before.status },
    after: { name: after.name, status: after.status },
  });
  await recordClientStatusChange(actor, before, after);
  return after;
}

// --- Logo -------------------------------------------------------------------

/** Anteprima autenticata di un allegato (route `/api/v1/attachments/:id/preview`). */
function attachmentPreviewUrl(attachmentId: string): string {
  return `/api/v1/attachments/${attachmentId}/preview`;
}

/**
 * Imposta il logo del cliente, o lo azzera con `attachmentId` null.
 *
 * Stesso permesso della modifica anagrafica (`canManageClients`): il logo è un
 * dato del cliente come l'indirizzo. L'allegato deve essere ancora vivo,
 * appartenere a QUESTO cliente ed essere un raster fra
 * `CLIENT_LOGO_MIME_TYPES`: un id arbitrario non deve poter trasformare un
 * file altrui nell'intestazione di un preventivo. Deve inoltre stare sotto
 * `MAX_CLIENT_LOGO_BYTES`, altrimenti il documento sfonderebbe il cap del
 * sidecar PDF e la versione nascerebbe senza stampa.
 *
 * Azzerare non cancella il file: resta fra gli allegati del cliente, dove è
 * stato caricato. L'audit segue la convenzione di `updateClient`
 * (`client.updated`), con il solo campo toccato in before/after.
 */
export async function setClientLogo(
  actor: AuthUser,
  clientId: string,
  attachmentId: string | null,
): Promise<ClientRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  const { attachmentId: id } = setClientLogoSchema.parse({ attachmentId });
  const before = await clientRepo.findById(clientId);
  if (!before) throw new NotFoundError("Cliente non trovato");

  if (id) {
    // `findById` del repo allegati filtra già i soft delete.
    const attachment = await attachmentRepo.findById(id);
    if (
      !attachment ||
      attachment.entityType !== "client" ||
      attachment.entityId !== clientId
    ) {
      // NotFound e non Forbidden: un allegato di un altro cliente non deve
      // nemmeno risultare esistente da qui.
      throw new NotFoundError("Allegato non trovato");
    }
    if (!CLIENT_LOGO_MIME_TYPES.includes(attachment.mimeType)) {
      throw new ValidationError(
        "Formato logo non supportato: usa PNG, JPEG, WebP o SVG",
      );
    }
    // Tetto più basso di quello degli allegati: vedi MAX_CLIENT_LOGO_BYTES per
    // l'aritmetica (data-URI in base64 contro il cap del body del sidecar).
    // Il controllo sta QUI e non nella server action perché questo è il punto in
    // cui un allegato diventa logo: vale anche per un file già caricato che
    // viene promosso a logo, non solo per l'upload dalla card.
    if (attachment.fileSize > MAX_CLIENT_LOGO_BYTES) {
      throw new ValidationError(
        `Logo troppo grande: massimo ${formatBytes(MAX_CLIENT_LOGO_BYTES)}`,
      );
    }
  }

  const after = await clientRepo.setLogoAttachment(clientId, id, actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "client.updated",
    entityType: "Client",
    entityId: clientId,
    before: { logoAttachmentId: before.logoAttachmentId },
    after: { logoAttachmentId: after.logoAttachmentId },
  });
  return after;
}

/**
 * Logo del cliente pronto da mostrare, `null` se non c'è o se l'allegato è
 * stato nel frattempo cestinato.
 *
 * Risolutore di composizione SENZA controllo permessi, per costruzione: lo
 * chiamano service che hanno già autorizzato la lettura (`getQuoteDocumentData`)
 * e server component già dietro `getClient`. Non espone comunque nulla, perché
 * l'URL restituito è servito da una route autenticata.
 */
export async function getClientLogo(
  clientId: string,
): Promise<ClientLogo | null> {
  const attachment = await clientRepo.findLogoAttachment(clientId);
  if (!attachment) return null;
  return {
    attachmentId: attachment.id,
    previewUrl: attachmentPreviewUrl(attachment.id),
  };
}

/** Totale incassi (pagamenti received) per una lista di clienti. Solo owner/admin. */
export async function listClientRevenues(
  actor: AuthUser,
  clientIds: string[],
): Promise<Record<string, number>> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  return clientRepo.listReceivedByClient(clientIds);
}

/**
 * Archivia un cliente: imposta solo status=archived (nessun soft delete).
 * Un cliente archiviato resta visibile in lista/filtri ed è ancora
 * raggiungibile per riportarlo a un altro stato.
 */
export async function archiveClient(
  actor: AuthUser,
  id: string,
): Promise<ClientRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  const before = await clientRepo.findById(id);
  if (!before) throw new NotFoundError("Cliente non trovato");
  const after = await clientRepo.update(
    id,
    { status: ClientStatus.archived },
    actor.id,
  );
  await writeAuditLog({
    userId: actor.id,
    action: "client.archived",
    entityType: "Client",
    entityId: id,
    before,
    after,
  });
  await recordClientStatusChange(actor, before, after);
  return after;
}

export async function deleteClient(
  actor: AuthUser,
  id: string,
): Promise<ClientRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  const before = await clientRepo.findById(id);
  if (!before) throw new NotFoundError("Cliente non trovato");
  const after = await clientRepo.softDelete(id, actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "client.deleted",
    entityType: "Client",
    entityId: id,
    before,
    after: { deletedAt: after.deletedAt },
  });
  return after;
}

// --- Contatti ---

export async function addContact(
  actor: AuthUser,
  input: unknown,
): Promise<ContactRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  const data = createContactSchema.parse(input);
  if (!data.clientId || !(await clientRepo.exists(data.clientId))) {
    throw new NotFoundError("Cliente non trovato");
  }
  if (data.isPrimary) await clientRepo.unsetPrimaryContacts({ clientId: data.clientId });
  return clientRepo.addContact(data);
}

export async function updateContact(
  actor: AuthUser,
  contactId: string,
  clientId: string,
  input: unknown,
): Promise<ContactRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  const data = updateContactSchema.parse(input);
  // Il contatto deve essere di QUEL cliente: altrimenti isPrimary azzererebbe
  // i primari di un cliente estraneo.
  const contact = await clientRepo.findContact(contactId);
  if (!contact || contact.clientId !== clientId) {
    throw new NotFoundError("Contatto non trovato");
  }
  if (data.isPrimary) await clientRepo.unsetPrimaryContacts({ clientId });
  return clientRepo.updateContact(contactId, data);
}

export async function removeContact(
  actor: AuthUser,
  contactId: string,
): Promise<ContactRecord> {
  requirePermission(canManageClients(actor), "Solo owner/admin");
  if (!(await clientRepo.findContact(contactId))) {
    throw new NotFoundError("Contatto non trovato");
  }
  return clientRepo.softDeleteContact(contactId);
}
