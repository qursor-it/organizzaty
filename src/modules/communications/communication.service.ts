import { NotFoundError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { canReadClients } from "@/modules/clients/client.permissions";
import { canReadLeads } from "@/modules/leads/lead.permissions";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import * as communicationRepo from "./communication.repository";
import {
  canAccessCommunications,
  canDeleteCommunication,
  canEditCommunication,
} from "./communication.permissions";
import {
  createCommunicationSchema,
  listCommunicationsSchema,
  recontactQuerySchema,
  searchCommunicationsSchema,
  updateCommunicationSchema,
} from "./communication.schema";
import type {
  CommunicationData,
  CommunicationDirection,
  CommunicationKind,
  RecontactClient,
  RecontactLead,
} from "./communication.types";

const KIND_LABEL: Record<CommunicationKind, string> = {
  email: "Email",
  call: "Chiamata",
  meeting: "Meeting",
};

const DIRECTION_LABEL: Record<CommunicationDirection, string> = {
  inbound: "in entrata",
  outbound: "in uscita",
  internal: "interna",
};

export async function listCommunications(
  actor: AuthUser,
  input: unknown,
): Promise<CommunicationData[]> {
  requirePermission(canAccessCommunications(actor));
  const { clientId, leadId } = listCommunicationsSchema.parse(input);
  return clientId
    ? communicationRepo.listForClient(clientId)
    : communicationRepo.listForLead(leadId!);
}

/**
 * Pagina di comunicazioni col totale vero, per l'agente: `limit` (default 10)
 * evita di caricare tutto lo storico per mostrarne dieci, e `total` è il
 * conteggio reale — la lista della UI resta senza limite, come sempre.
 */
export async function listCommunicationsPage(
  actor: AuthUser,
  input: unknown,
): Promise<{ items: CommunicationData[]; total: number }> {
  requirePermission(canAccessCommunications(actor));
  const { clientId, leadId, limit } = listCommunicationsSchema.parse(input);
  return communicationRepo.listPageFor(
    clientId ? { clientId } : { leadId: leadId! },
    limit ?? 10,
  );
}

/** Indirizzi delle caselle attive dell'attore: la chiave di visibilita' delle email non abbinate. */
function visibleAddresses(actor: AuthUser): Promise<string[]> {
  return communicationRepo.activeAddressesOf(actor.id, actor.isServiceAccount);
}

/**
 * Una comunicazione con il corpo: stesso gate di lettura della lista. Un'email
 * non abbinata a cliente o lead che non passa da una casella attiva
 * dell'attore e' "non trovata" (404, non 403: non si rivela che esiste).
 */
export async function getCommunication(
  actor: AuthUser,
  id: string,
): Promise<CommunicationData> {
  requirePermission(canAccessCommunications(actor));
  const found = await communicationRepo.findByIdFull(id, await visibleAddresses(actor));
  if (!found) throw new NotFoundError("Comunicazione non trovata");
  return found;
}

export async function searchCommunications(
  actor: AuthUser,
  input: unknown,
): Promise<CommunicationData[]> {
  requirePermission(canAccessCommunications(actor));
  const { q, clientId, limit } = searchCommunicationsSchema.parse(input);
  return communicationRepo.search(q, clientId, limit, await visibleAddresses(actor));
}

export async function createCommunication(
  actor: AuthUser,
  input: unknown,
): Promise<CommunicationData> {
  requirePermission(canAccessCommunications(actor));
  const data = createCommunicationSchema.parse(input);

  // Dedup idempotente: se l'externalId esiste già, non duplichiamo.
  if (data.externalId) {
    const existing = await communicationRepo.findByExternalId(data.externalId);
    if (existing) {
      const found = await communicationRepo.findById(existing.id);
      if (found) {
        const list = found.clientId
          ? await communicationRepo.listForClient(found.clientId)
          : await communicationRepo.listForLead(found.leadId!);
        const match = list.find((c) => c.id === existing.id);
        if (match) return match;
      }
    }
  }

  const occurredAt = data.occurredAt ?? new Date();
  const created = await communicationRepo.create({
    ...data,
    occurredAt,
    createdById: actor.id,
  });

  const title = `${KIND_LABEL[created.kind]} ${DIRECTION_LABEL[created.direction]}${
    created.subject ? `: ${created.subject}` : ""
  }`;
  // Timeline è aggregata per cliente: nessun evento per outreach solo sul lead.
  if (created.clientId) {
    await recordTimelineEvent({
      entityType: "Communication",
      entityId: created.id,
      clientId: created.clientId,
      type: "communication_logged",
      title,
      description: created.body.slice(0, 200),
      occurredAt: created.occurredAt,
      createdById: actor.id,
    });
  }

  return created;
}

/**
 * Aggiorna i campi "metadata" di una comunicazione (subject, kind, direction,
 * occurredAt, from/to, durata) ed eventualmente il corpo (`body`). Di norma
 * `body` è un documento collaborativo live (Yjs + Hocuspocus, campo
 * registrato come "communication.body" in src/lib/collab/registry.ts,
 * itemPolicy "creatorOrManage") che il sidecar persiste in autonomia — in tal
 * caso il chiamante (Server Action) non lo passa affatto (`undefined`, stesso
 * pattern di `updateNote` in src/modules/notes/note.service.ts). Se invece il
 * sidecar/WS non è raggiungibile, l'editor degrada a form-submitted (vedi
 * collab-editor.tsx) e `body` arriva davvero: in quel caso va scritto.
 */
export async function updateCommunication(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<CommunicationData> {
  const existing = await communicationRepo.findById(id, await visibleAddresses(actor));
  if (!existing) throw new NotFoundError("Comunicazione non trovata");
  requirePermission(
    canEditCommunication(actor, existing.createdById),
    "Non puoi modificare questa comunicazione",
  );
  const data = updateCommunicationSchema.parse(input);
  return communicationRepo.update(id, {
    kind: data.kind,
    direction: data.direction,
    subject: data.subject,
    body: data.body,
    occurredAt: data.occurredAt,
    fromAddress: data.fromAddress,
    toAddresses: data.toAddresses,
    durationMinutes: data.durationMinutes,
  });
}

export async function deleteCommunication(
  actor: AuthUser,
  id: string,
): Promise<void> {
  const existing = await communicationRepo.findById(id, await visibleAddresses(actor));
  if (!existing) throw new NotFoundError("Comunicazione non trovata");
  requirePermission(
    canDeleteCommunication(actor, existing.createdById),
    "Non puoi cancellare questa comunicazione",
  );
  await communicationRepo.softDelete(id);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Clienti attivi che non sentiamo da almeno `days` giorni.
 *
 * Ordinati dal contatto più vecchio; i mai contattati in coda (passano sempre
 * il filtro: nessun contatto è "più vecchio di N giorni" per qualunque N, ma
 * senza data non possono guidare l'ordinamento). `now` è iniettabile per i
 * test, il confronto è in giorni pieni sull'istante — niente confini di
 * giornata: "30 giorni di silenzio" è una soglia, non un calendario.
 *
 * Permessi: lettura clienti E accesso comunicazioni — la lista incrocia
 * entrambe le cose, e chi non può vedere una delle due non deve dedurla da qui.
 */
export async function listClientsToRecontact(
  actor: AuthUser,
  input: unknown,
  now: Date = new Date(),
): Promise<RecontactClient[]> {
  requirePermission(canReadClients(actor) && canAccessCommunications(actor));
  const { days, limit } = recontactQuerySchema.parse(input);

  const rows = await communicationRepo.clientsWithLastContact();
  const soglia = now.getTime() - days * DAY_MS;

  const contattati = rows
    .filter((r) => r.lastContactAt !== null && r.lastContactAt.getTime() <= soglia)
    .sort((a, b) => a.lastContactAt!.getTime() - b.lastContactAt!.getTime());
  const maiContattati = rows.filter((r) => r.lastContactAt === null);

  return [...contattati, ...maiContattati].slice(0, limit).map((r) => ({
    clientId: r.clientId,
    clientName: r.clientName,
    lastContactAt: r.lastContactAt,
    daysSince: r.lastContactAt
      ? Math.floor((now.getTime() - r.lastContactAt.getTime()) / DAY_MS)
      : null,
  }));
}

/**
 * Lead non chiusi che non sentiamo da almeno `days` giorni: stesso calcolo e
 * stessi permessi della versione clienti (lettura lead E accesso
 * comunicazioni), ma sulla pipeline commerciale.
 */
export async function listLeadsToRecontact(
  actor: AuthUser,
  input: unknown,
  now: Date = new Date(),
): Promise<RecontactLead[]> {
  requirePermission(canReadLeads(actor) && canAccessCommunications(actor));
  const { days, limit } = recontactQuerySchema.parse(input);

  const rows = await communicationRepo.leadsWithLastContact();
  const soglia = now.getTime() - days * DAY_MS;

  const contattati = rows
    .filter((r) => r.lastContactAt !== null && r.lastContactAt.getTime() <= soglia)
    .sort((a, b) => a.lastContactAt!.getTime() - b.lastContactAt!.getTime());
  const maiContattati = rows.filter((r) => r.lastContactAt === null);

  return [...contattati, ...maiContattati].slice(0, limit).map((r) => ({
    leadId: r.leadId,
    leadName: r.leadName,
    companyName: r.companyName,
    status: r.status,
    lastContactAt: r.lastContactAt,
    daysSince: r.lastContactAt
      ? Math.floor((now.getTime() - r.lastContactAt.getTime()) / DAY_MS)
      : null,
  }));
}
