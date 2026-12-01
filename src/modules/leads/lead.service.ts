import { ClientStatus, ClientType, LeadStatus } from "@/generated/prisma/client";
import { transaction } from "@/lib/db";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { statusLabel } from "@/lib/status-badge";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import { createClientSchema, createContactSchema } from "@/modules/clients/client.schema";
import * as clientRepo from "@/modules/clients/client.repository";
import type { ClientRecord, ContactRecord } from "@/modules/clients/client.types";
import { appUrl } from "@/lib/app-url";
import { notifyUsers } from "@/modules/notifications/notification.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import * as leadRepo from "./lead.repository";
import { canManageLeads, canReadLeads } from "./lead.permissions";
import {
  changeLeadStatusSchema,
  createLeadSchema,
  leadIntakeSchema,
  listLeadsQuerySchema,
  updateLeadSchema,
} from "./lead.schema";
import type { LeadData, PaginatedLeads } from "./lead.types";

export async function listLeads(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedLeads> {
  requirePermission(canReadLeads(actor));
  return leadRepo.list(listLeadsQuerySchema.parse(query ?? {}));
}

export async function listLeadOptions(
  actor: AuthUser,
): Promise<{ id: string; name: string }[]> {
  requirePermission(canReadLeads(actor));
  return leadRepo.listOptions();
}

export async function getLead(actor: AuthUser, id: string): Promise<LeadData> {
  requirePermission(canReadLeads(actor));
  const lead = await leadRepo.findById(id);
  if (!lead) throw new NotFoundError("Lead non trovato");
  return lead;
}

export async function createLead(
  actor: AuthUser,
  input: unknown,
): Promise<LeadData> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const { contacts, ...data } = createLeadSchema.parse(input);
  const created = await leadRepo.create(
    { ...data, name: data.name || data.companyName },
    actor.id,
  );
  for (const c of contacts ?? []) {
    if (c.isPrimary) await clientRepo.unsetPrimaryContacts({ leadId: created.id });
    await clientRepo.addContact({ ...c, leadId: created.id });
  }
  return created;
}

/**
 * Lead da un form contatti di un sito (POST /api/v1/leads/intake). Mappa il
 * payload generico su `createLead`, che resta l'unico punto di creazione
 * (permessi e contatti inclusi). Ritorna solo l'id: il sito non deve leggere
 * dati della board.
 */
export async function createLeadFromForm(
  actor: AuthUser,
  input: unknown,
): Promise<{ id: string }> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const d = leadIntakeSchema.parse(input);
  const extra = Object.entries(d.fields ?? {}).map(([k, v]) => `${k}: ${String(v)}`);
  // createLeadSchema accetta note fino a 2000 caratteri: oltre si tronca invece di rifiutare il contatto.
  const notes = [d.message, extra.join("\n")].filter(Boolean).join("\n\n").slice(0, 2000);
  const lead = await createLead(actor, {
    name: d.name,
    companyName: d.company ?? d.name,
    email: d.email,
    phone: d.phone,
    source: d.source ?? "Form sito web",
    notes,
    contacts: [{ firstName: d.name, email: d.email, phone: d.phone, isPrimary: true }],
  });
  await notifyUsers({
    type: "lead_form_received",
    leadId: lead.id,
    leadName: d.company ? `${d.name} (${d.company})` : d.name,
    source: d.source ?? "Form sito web",
    leadUrl: appUrl(`/dashboard/lead/${lead.id}`),
  });
  return { id: lead.id };
}

export async function updateLead(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<LeadData> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const existing = await leadRepo.findById(id);
  if (!existing) throw new NotFoundError("Lead non trovato");
  const { expectedUpdatedAt, ...data } = updateLeadSchema.parse(input);
  return leadRepo.update(id, data, actor.id, expectedUpdatedAt);
}

/**
 * Archivia un lead: imposta solo status=archived (nessun soft delete), così
 * resta visibile in lista/filtri e raggiungibile per cambiargli di nuovo
 * stato. Usata dall'endpoint REST DELETE (vedi src/app/api/v1/leads/[id]).
 */
export async function archiveLead(
  actor: AuthUser,
  id: string,
): Promise<LeadData> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const existing = await leadRepo.findById(id);
  if (!existing) throw new NotFoundError("Lead non trovato");
  return leadRepo.update(id, { status: LeadStatus.archived }, actor.id);
}

export async function deleteLead(
  actor: AuthUser,
  id: string,
): Promise<LeadData> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const existing = await leadRepo.findById(id);
  if (!existing) throw new NotFoundError("Lead non trovato");
  const deleted = await leadRepo.softDelete(id, actor.id);
  await writeAuditLog({
    userId: actor.id,
    action: "lead.deleted",
    entityType: "Lead",
    entityId: id,
    before: existing,
    after: { deletedAt: deleted.deletedAt },
  });
  return deleted;
}

/** Cambio di stato rapido (usato dal selettore in cima alla pagina lead). */
export async function changeLeadStatus(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<LeadData> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const existing = await leadRepo.findById(id);
  if (!existing) throw new NotFoundError("Lead non trovato");
  const { status } = changeLeadStatusSchema.parse(input);
  return leadRepo.update(id, { status }, actor.id);
}

/**
 * Converte un lead in cliente: crea il Client (audit client.created via service
 * clienti), collega convertedClientId e registra audit lead.converted.
 * Il progetto si crea separatamente (vedi feature 03).
 */
export async function convertLead(
  actor: AuthUser,
  id: string,
): Promise<{ lead: LeadData; client: ClientRecord }> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const lead = await leadRepo.findById(id);
  if (!lead) throw new NotFoundError("Lead non trovato");
  if (lead.convertedClientId) {
    throw new ConflictError("Lead già convertito");
  }

  const clientData = createClientSchema.parse({
    name: lead.companyName,
    type: ClientType.company,
    primaryEmail: lead.email ?? undefined,
    phone: lead.phone ?? undefined,
    notes: lead.notes ?? undefined,
  });

  // Create cliente + conversione lead + riassegno contatti in un'unica
  // transazione: un crash a metà lascerebbe un cliente orfano senza il lead
  // marcato convertito (o viceversa). Niente service createClient: scrive
  // audit/timeline suoi fuori tx, qui l'audit client.created va dentro la tx.
  const client = await transaction(async (tx) => {
    const client = await clientRepo.create(clientData, actor.id, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "client.created",
        entityType: "Client",
        entityId: client.id,
        after: client,
      },
      tx,
    );
    // Write guardata: se il lead risulta già convertito (conversione
    // concorrente), niente client orfano — la tx fa rollback anche della
    // create appena fatta.
    const converted = await leadRepo.markConverted(id, client.id, actor.id, tx);
    if (!converted) {
      throw new ConflictError("Lead già convertito");
    }
    // I contatti del lead (chi ha chiamato/inserito) diventano contatti del cliente.
    await clientRepo.reassignContactsToClient(id, client.id, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "lead.converted",
        entityType: "Lead",
        entityId: id,
        before: { name: lead.name, convertedClientId: null },
        after: { name: lead.name, convertedClientId: client.id },
      },
      tx,
    );
    return client;
  });
  const updatedLead: LeadData = {
    ...lead,
    convertedClientId: client.id,
    status: LeadStatus.won,
  };

  // ponytail: timeline/notifiche best-effort fuori dalla tx — l'integrità riguarda solo i dati economici
  await recordTimelineEvent({
    entityType: "Lead",
    entityId: id,
    clientId: client.id,
    type: "lead_converted",
    title: `Lead convertito in cliente: ${client.name}`,
    createdById: actor.id,
  });

  return { lead: updatedLead, client };
}

/**
 * Converte un cliente in lead (potenziale): crea il Lead dai dati del Cliente
 * e archivia il Cliente. Utile per spostare un cliente che non ha ancora
 * contratti/fatture nella pipeline dei potenziali.
 */
export async function convertClientToLead(
  actor: AuthUser,
  clientId: string,
): Promise<LeadData> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const client = await clientRepo.findById(clientId);
  if (!client) throw new NotFoundError("Cliente non trovato");

  // Create lead + archiviazione cliente in un'unica transazione. Niente
  // service archiveClient: scrive audit/timeline suoi fuori tx, qui l'audit
  // client.updated va dentro la tx insieme alla create del lead.
  const lead = await transaction(async (tx) => {
    const created = await leadRepo.create(
      {
        name: client.name,
        companyName: client.name,
        email: client.primaryEmail ?? undefined,
        phone: client.phone ?? undefined,
        notes: client.notes ?? undefined,
        status: "new" as const,
      },
      actor.id,
      tx,
    );
    await clientRepo.update(clientId, { status: ClientStatus.archived }, actor.id, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "client.updated",
        entityType: "Client",
        entityId: clientId,
        before: { name: client.name, status: client.status },
        after: { name: client.name, status: "archived", convertedToLeadId: created.id },
      },
      tx,
    );
    return created;
  });

  // ponytail: timeline/notifiche best-effort fuori dalla tx — l'integrità riguarda solo i dati economici
  if (client.status !== ClientStatus.archived) {
    await recordTimelineEvent({
      entityType: "Client",
      entityId: clientId,
      clientId,
      type: "client_status_changed",
      title: `Stato: ${statusLabel("client", client.status)} → ${statusLabel("client", "archived")}`,
      createdById: actor.id,
    });
  }

  return lead;
}

// --- Contatti del lead (portati sul Client alla conversione) ---

export async function listLeadContacts(
  actor: AuthUser,
  leadId: string,
): Promise<ContactRecord[]> {
  requirePermission(canReadLeads(actor));
  return clientRepo.listContactsForLead(leadId);
}

export async function addLeadContact(
  actor: AuthUser,
  leadId: string,
  input: unknown,
): Promise<ContactRecord> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  const data = createContactSchema.parse({ ...(input as object), leadId });
  if (data.isPrimary) await clientRepo.unsetPrimaryContacts({ leadId });
  return clientRepo.addContact(data);
}

export async function removeLeadContact(
  actor: AuthUser,
  contactId: string,
): Promise<ContactRecord> {
  requirePermission(canManageLeads(actor), "Solo owner/admin");
  return clientRepo.softDeleteContact(contactId);
}
