import { ClientStatus, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import { addressMatch, recipientIs, visibilityWhere } from "./communication.visibility";
import type {
  CommunicationData,
  CommunicationDirection,
  CommunicationKind,
} from "./communication.types";
import { displayUserName } from "@/lib/user-name";

interface CommunicationRow {
  id: string;
  clientId: string | null;
  leadId: string | null;
  contactId: string | null;
  kind: CommunicationKind;
  direction: CommunicationDirection;
  subject: string | null;
  body: string;
  occurredAt: Date;
  fromAddress: string | null;
  toAddresses: string | null;
  durationMinutes: number | null;
  createdById: string | null;
  createdAt: Date;
}

/** Risolve i nomi degli autori in una sola query (nessuna FK sul modello). */
async function withAuthorNames(
  rows: CommunicationRow[],
): Promise<CommunicationData[]> {
  const ids = [
    ...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x)),
  ];
  const users = ids.length
    ? await prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    ...r,
    createdByName: r.createdById ? displayUserName(nameById.get(r.createdById)) : null,
  }));
}

const ROW_SELECT = {
  id: true,
  clientId: true,
  leadId: true,
  contactId: true,
  kind: true,
  direction: true,
  subject: true,
  body: true,
  occurredAt: true,
  fromAddress: true,
  toAddresses: true,
  durationMinutes: true,
  createdById: true,
  createdAt: true,
} as const;

export async function listForClient(
  clientId: string,
): Promise<CommunicationData[]> {
  const rows = await prisma.communication.findMany({
    where: { clientId, deletedAt: null },
    orderBy: { occurredAt: "desc" },
    select: ROW_SELECT,
  });
  return withAuthorNames(rows as CommunicationRow[]);
}

export async function listForLead(leadId: string): Promise<CommunicationData[]> {
  const rows = await prisma.communication.findMany({
    where: { leadId, deletedAt: null },
    orderBy: { occurredAt: "desc" },
    select: ROW_SELECT,
  });
  return withAuthorNames(rows as CommunicationRow[]);
}

/**
 * Pagina di comunicazioni (cliente o lead) col totale VERO: la lista
 * dell'agente non deve caricare tutto il storico per mostrarne 10, né
 * riportare un totale troncato.
 */
export async function listPageFor(
  where: { clientId: string } | { leadId: string },
  limit: number,
): Promise<{ items: CommunicationData[]; total: number }> {
  const filters = { ...where, deletedAt: null };
  const [rows, total] = await Promise.all([
    prisma.communication.findMany({
      where: filters,
      orderBy: { occurredAt: "desc" },
      take: limit,
      select: ROW_SELECT,
    }),
    prisma.communication.count({ where: filters }),
  ]);
  return { items: await withAuthorNames(rows as CommunicationRow[]), total };
}

/** Cliente attivo con la data dell'ultima comunicazione (null = mai contattato). */
export interface ClientLastContactRow {
  clientId: string;
  clientName: string;
  lastContactAt: Date | null;
}

/**
 * Clienti attivi con la data dell'ultima comunicazione registrata.
 *
 * Due query e un join in memoria: il `groupBy` con `_max(occurredAt)` cammina
 * sull'indice `[clientId, occurredAt]`, l'anagrafica porta i nomi dei soli
 * clienti attivi. È l'aggregato che risponde a "chi non sentiamo da un po'"
 * in un colpo solo — l'alternativa (una `listForClient` per cliente e il
 * confronto delle date fatto dal chiamante) è il pattern che l'esperienza
 * degli agenti ha già dimostrato fragile su liste lunghe.
 */
export async function clientsWithLastContact(): Promise<ClientLastContactRow[]> {
  const [clients, groups] = await Promise.all([
    prisma.client.findMany({
      where: { deletedAt: null, status: ClientStatus.active },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.communication.groupBy({
      by: ["clientId"],
      where: { deletedAt: null, clientId: { not: null } },
      _max: { occurredAt: true },
    }),
  ]);
  const ultimoPerCliente = new Map(
    groups.map((g) => [g.clientId, g._max.occurredAt]),
  );
  return clients.map((c) => ({
    clientId: c.id,
    clientName: c.name,
    lastContactAt: ultimoPerCliente.get(c.id) ?? null,
  }));
}

/** Lead aperto con la data dell'ultima comunicazione (null = mai contattato). */
export interface LeadLastContactRow {
  leadId: string;
  leadName: string;
  companyName: string | null;
  status: string;
  lastContactAt: Date | null;
}

/**
 * Lead non chiusi (né convertiti) con l'ultima comunicazione registrata.
 * Gemello di `clientsWithLastContact` per la pipeline: risponde a "quali lead
 * stiamo trascurando" senza una chiamata per lead.
 */
export async function leadsWithLastContact(): Promise<LeadLastContactRow[]> {
  const [leads, groups] = await Promise.all([
    prisma.lead.findMany({
      where: { deletedAt: null, convertedClientId: null, status: { notIn: ["won", "lost", "not_interested", "archived"] } },
      select: { id: true, name: true, companyName: true, status: true },
      orderBy: { companyName: "asc" },
    }),
    prisma.communication.groupBy({
      by: ["leadId"],
      where: { deletedAt: null, leadId: { not: null } },
      _max: { occurredAt: true },
    }),
  ]);
  const ultimoPerLead = new Map(groups.map((g) => [g.leadId, g._max.occurredAt]));
  return leads.map((l) => ({
    leadId: l.id,
    leadName: l.name,
    companyName: l.companyName,
    status: l.status,
    lastContactAt: ultimoPerLead.get(l.id) ?? null,
  }));
}

/**
 * Ricerca full-text (italiano) sulla colonna generata `searchVector` (GIN).
 * Usa $queryRaw perché la colonna è gestita via SQL e non è nello schema Prisma.
 * I valori sono passati come parametri (niente SQL injection). L'azienda è un
 * filtro esplicito: l'estensione di Prisma non vede lo SQL grezzo.
 */
export async function search(
  q: string,
  clientId: string | undefined,
  limit: number,
  addresses: string[] = [],
): Promise<CommunicationData[]> {
  const clientFilter = clientId
    ? Prisma.sql`AND "clientId" = ${clientId}`
    : Prisma.empty;
  // Stessa regola di `visibilityWhere`, in SQL: l'indirizzo e' una voce intera
  // della lista dei destinatari (virgole, spazi ignorati).
  const lowerAddrs = addresses.map((a) => a.toLowerCase());
  const visibility = Prisma.sql`AND (
        "kind"::text <> 'email'
        OR "clientId" IS NOT NULL
        OR "leadId" IS NOT NULL
        OR EXISTS (
          SELECT 1 FROM unnest(${lowerAddrs}::text[]) AS a(addr)
          WHERE lower("fromAddress") = a.addr
             OR position(',' || a.addr || ',' IN ',' || replace(lower(coalesce("toAddresses", '')), ' ', '') || ',') > 0
        )
      )`;
  const organizationId = await currentOrganizationId();
  const rows = await prisma.$queryRaw<CommunicationRow[]>(Prisma.sql`
    SELECT "id", "clientId", "leadId", "contactId", "kind", "direction", "subject",
           "body", "occurredAt", "fromAddress", "toAddresses",
           "durationMinutes", "createdById", "createdAt"
    FROM "Communication"
    WHERE "organizationId" = ${organizationId}
      AND "deletedAt" IS NULL
      AND "searchVector" @@ plainto_tsquery('italian', ${q})
      ${clientFilter}
      ${visibility}
    ORDER BY ts_rank("searchVector", plainto_tsquery('italian', ${q})) DESC,
             "occurredAt" DESC
    LIMIT ${limit}
  `);
  return withAuthorNames(rows);
}

export interface EmailWithMatch extends CommunicationData {
  clientName: string | null;
  /** Ragione sociale del lead collegato (o il nome, se manca). */
  leadName: string | null;
  /** Nome dell'header From salvato dalla sync; `null` sulle email più vecchie. */
  fromName: string | null;
}

/**
 * Filtro della casella email: le email che passano da almeno uno degli
 * `addresses` (gli account dell'utente), con ricerca, direzione e match
 * opzionali.
 */
export interface EmailFilter {
  addresses: string[];
  search?: string;
  direction?: "inbound" | "outbound";
  onlyUnmatched?: boolean;
}

/**
 * Indirizzi delle caselle attive (non scollegate) dell'utente, nella sua
 * azienda (l'estensione di Prisma filtra per organizzazione). Un account
 * macchina non ha caselle personali: non ne ha mai.
 */
export async function activeAddressesOf(
  userId: string,
  isServiceAccount = false,
): Promise<string[]> {
  if (isServiceAccount) return [];
  const rows = await prisma.emailAccount.findMany({
    where: { userId, deletedAt: null },
    select: { emailAddress: true },
  });
  return rows.map((r) => r.emailAddress);
}

function emailWhere(filter: EmailFilter): Prisma.CommunicationWhereInput {
  const search = filter.search?.trim();
  const and: Prisma.CommunicationWhereInput[] = [addressMatch(filter.addresses)];
  if (search) {
    const contains = { contains: search, mode: "insensitive" as const };
    and.push({
      OR: [
        { subject: contains },
        { fromAddress: contains },
        { toAddresses: contains },
        { body: contains },
      ],
    });
  }
  return {
    deletedAt: null,
    kind: "email",
    ...(filter.onlyUnmatched ? { clientId: null, leadId: null } : {}),
    ...(filter.direction ? { direction: filter.direction } : {}),
    AND: and,
  };
}

const EMAIL_SELECT = { ...ROW_SELECT, metadata: true } as const;

function fromNameOf(metadata: Prisma.JsonValue | null): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null;
  }
  const name = (metadata as Record<string, unknown>).fromName;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

/** Nomi di clienti e lead collegati, risolti in due query per tutta la pagina. */
async function withMatchNames(
  rows: (CommunicationRow & { metadata: Prisma.JsonValue | null })[],
): Promise<EmailWithMatch[]> {
  const data = await withAuthorNames(rows);
  const clientIds = [
    ...new Set(rows.map((r) => r.clientId).filter((x): x is string => !!x)),
  ];
  const leadIds = [
    ...new Set(rows.map((r) => r.leadId).filter((x): x is string => !!x)),
  ];
  const [clients, leads] = await Promise.all([
    clientIds.length
      ? prisma.client.findMany({
          where: { id: { in: clientIds } },
          select: { id: true, name: true },
        })
      : [],
    leadIds.length
      ? prisma.lead.findMany({
          where: { id: { in: leadIds } },
          select: { id: true, name: true, companyName: true },
        })
      : [],
  ]);
  const clientNameById = new Map(clients.map((c) => [c.id, c.name]));
  const leadNameById = new Map(
    leads.map((l) => [l.id, l.companyName || l.name]),
  );
  return data.map((r, i) => ({
    ...r,
    clientName: r.clientId ? (clientNameById.get(r.clientId) ?? null) : null,
    leadName: r.leadId ? (leadNameById.get(r.leadId) ?? null) : null,
    fromName: fromNameOf(rows[i]!.metadata),
  }));
}

/** Pagina della casella email, dalla più recente. */
export async function listEmails(
  filter: EmailFilter,
  page: { skip: number; take: number },
): Promise<EmailWithMatch[]> {
  if (filter.addresses.length === 0) return [];
  const rows = await prisma.communication.findMany({
    where: emailWhere(filter),
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    skip: page.skip,
    take: page.take,
    select: EMAIL_SELECT,
  });
  return withMatchNames(rows as (CommunicationRow & { metadata: Prisma.JsonValue | null })[]);
}

/** Totale della casella con lo stesso filtro di `listEmails`. */
export async function countEmails(filter: EmailFilter): Promise<number> {
  if (filter.addresses.length === 0) return 0;
  return prisma.communication.count({ where: emailWhere(filter) });
}

/**
 * Una email, ma solo se passa da uno degli `addresses`: è il controllo che
 * impedisce di aprire per id l'email di un altro utente.
 */
export async function findEmailInAddresses(
  id: string,
  addresses: string[],
): Promise<EmailWithMatch | null> {
  if (addresses.length === 0) return null;
  const row = await prisma.communication.findFirst({
    where: { ...emailWhere({ addresses }), id },
    select: EMAIL_SELECT,
  });
  if (!row) return null;
  const [mapped] = await withMatchNames([
    row as CommunicationRow & { metadata: Prisma.JsonValue | null },
  ]);
  return mapped ?? null;
}

/**
 * Id delle email ancora senza collegamento scambiate con `counterpart`
 * (mittente o destinatario), fra quelle degli `addresses`.
 */
export async function listUnmatchedIdsByCounterpart(
  addresses: string[],
  counterpart: string,
): Promise<string[]> {
  if (addresses.length === 0 || !counterpart) return [];
  const address = counterpart.toLowerCase();
  const rows = await prisma.communication.findMany({
    where: {
      ...emailWhere({ addresses, onlyUnmatched: true }),
      OR: [
        { fromAddress: { equals: address, mode: "insensitive" } },
        ...recipientIs(address),
      ],
    },
    take: 500,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Collega (o scollega, con entrambi `null`) le email a un cliente o a un lead.
 * Un solo `updateMany`: il collegamento di un indirizzo si porta dietro anche
 * le altre email rimaste senza match.
 */
export async function setEntity(
  ids: string[],
  entity: { clientId: string | null; leadId: string | null },
): Promise<number> {
  if (ids.length === 0) return 0;
  const { count } = await prisma.communication.updateMany({
    where: { id: { in: ids }, deletedAt: null },
    data: entity,
  });
  return count;
}

export async function listEmailsByAddresses(
  emailAddresses: string[],
  limit: number = 50,
  onlyUnmatched: boolean = false,
): Promise<EmailWithMatch[]> {
  return listEmails(
    { addresses: emailAddresses, onlyUnmatched },
    { skip: 0, take: limit },
  );
}

/** Totale delle email degli account, con lo stesso filtro della lista. */
export async function countEmailsByAddresses(
  emailAddresses: string[],
  onlyUnmatched: boolean = false,
): Promise<number> {
  return countEmails({ addresses: emailAddresses, onlyUnmatched });
}

/** Email degli account indicati rimaste senza cliente né lead collegato. */
export async function listUnmatchedEmails(
  emailAddresses: string[],
): Promise<
  { id: string; fromAddress: string | null; toAddresses: string | null }[]
> {
  if (emailAddresses.length === 0) return [];

  const lowerAddrs = emailAddresses.map((a) => a.toLowerCase());
  return prisma.communication.findMany({
    where: {
      deletedAt: null,
      kind: "email",
      clientId: null,
      leadId: null,
      OR: [
        ...lowerAddrs.map((a) => ({
          fromAddress: { equals: a, mode: "insensitive" as const },
        })),
        ...lowerAddrs.flatMap(recipientIs),
      ],
    },
    take: 500,
    select: { id: true, fromAddress: true, toAddresses: true },
  });
}

export async function create(data: {
  clientId?: string;
  leadId?: string;
  contactId?: string;
  kind: CommunicationKind;
  direction: CommunicationDirection;
  subject?: string;
  body: string;
  occurredAt: Date;
  fromAddress?: string;
  toAddresses?: string;
  durationMinutes?: number;
  externalId?: string;
  metadata?: Prisma.InputJsonValue;
  createdById: string | null;
}): Promise<CommunicationData> {
  const r = await prisma.communication.create({ data });
  const [mapped] = await withAuthorNames([r as CommunicationRow]);
  return mapped;
}

/**
 * Come `create`, ma ritorna `null` invece di propagare la violazione di unique.
 *
 * Serve alla sync IMAP: il check `findByExternalId` e la create non sono
 * atomici, quindi due sync concorrenti sulla stessa mail (stesso `externalId`,
 * `@unique` globale) arrivano entrambe alla create e la seconda prende P2002 —
 * non è un errore, è il dedupe che ha funzionato.
 */
export async function createIfNew(
  data: Parameters<typeof create>[0],
): Promise<CommunicationData | null> {
  try {
    return await create(data);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return null;
    }
    throw error;
  }
}

/**
 * Aggiorna i campi "metadata" di una comunicazione (più eventualmente `body`).
 * In condizioni normali `body` è un documento collaborativo (vedi
 * communication.service.ts) scritto dal sidecar Yjs: il chiamante lo passa
 * qui SOLO quando il form lo porta davvero (editor di fallback, WS non
 * raggiungibile, vedi collab-editor.tsx) — `undefined` lascia la colonna
 * intatta (Prisma ignora le chiavi undefined).
 */
export async function update(
  id: string,
  data: {
    clientId?: string;
    leadId?: string;
    kind?: CommunicationKind;
    direction?: CommunicationDirection;
    subject?: string;
    body?: string;
    occurredAt?: Date;
    fromAddress?: string;
    toAddresses?: string;
    durationMinutes?: number;
  },
): Promise<CommunicationData> {
  const r = await prisma.communication.update({ where: { id }, data });
  const [mapped] = await withAuthorNames([r as CommunicationRow]);
  return mapped;
}

/**
 * `externalId` è `@unique` globale: il dedupe della sync deve vedere anche le
 * comunicazioni soft-deleted, altrimenti il re-insert fallisce con P2002.
 */
export async function findByExternalId(
  externalId: string,
): Promise<{ id: string } | null> {
  return prisma.communication.findFirst({
    where: { externalId },
    select: { id: true },
  });
}

/** Lettura completa (corpo incluso) di una singola comunicazione. */
export async function findByIdFull(
  id: string,
  addresses: string[] = [],
): Promise<CommunicationData | null> {
  const row = await prisma.communication.findFirst({
    where: { id, deletedAt: null, AND: [visibilityWhere(addresses)] },
    select: ROW_SELECT,
  });
  if (!row) return null;
  const [mapped] = await withAuthorNames([row as CommunicationRow]);
  return mapped;
}

export async function findById(
  id: string,
  addresses?: string[],
): Promise<{
  id: string;
  clientId: string | null;
  leadId: string | null;
  direction: string;
  fromAddress: string | null;
  toAddresses: string | null;
  createdById: string | null;
} | null> {
  return prisma.communication.findFirst({
    where: {
      id,
      deletedAt: null,
      ...(addresses ? { AND: [visibilityWhere(addresses)] } : {}),
    },
    select: {
      id: true,
      clientId: true,
      leadId: true,
      direction: true,
      fromAddress: true,
      toAddresses: true,
      createdById: true,
    },
  });
}

export async function softDelete(id: string): Promise<void> {
  await prisma.communication.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

export { visibilityWhere };
