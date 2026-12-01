import { Prisma } from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import type {
  AuditInput,
  AuditLogData,
  AuditRepoQuery,
  AuditStats,
  PaginatedAuditLogs,
} from "./audit.types";
import { displayUserName } from "@/lib/user-name";

/**
 * Accesso DB dell'audit log. È append-only: solo insert, mai update/delete.
 *
 * Il client è iniettabile (`Pick<DbClient, "auditLog">`) così la scrittura
 * può avvenire dentro una transazione del service chiamante, o essere mockata
 * nei test senza un database reale.
 */
export type AuditDbClient = Pick<DbClient, "auditLog">;

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return value as Prisma.InputJsonValue;
}

export async function insertAuditLog(
  input: AuditInput,
  client: AuditDbClient = prisma,
): Promise<void> {
  await client.auditLog.create({
    data: {
      userId: input.userId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: toJson(input.before),
      after: toJson(input.after),
      channel: input.channel ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
  });
}

/** Esiste almeno una entry di questa azione per questa entità? (decisioni di dominio, non elenco) */
export async function existsForEntity(entityId: string, action: string): Promise<boolean> {
  const row = await prisma.auditLog.findFirst({
    where: { entityId, action },
    select: { id: true },
  });
  return row !== null;
}

/** L'autore serve per nome, non solo per id: le entry restano leggibili nel tempo. */
const WITH_AUTHOR = { user: { select: { name: true } } } as const;

type AuditRow = Prisma.AuditLogGetPayload<{ include: typeof WITH_AUTHOR }>;

/** Azioni che un operatore della piattaforma scrive nel registro del cliente senza essere un suo utente. */
function isOperatorAction(action: string): boolean {
  return action.startsWith("support.session_") || action === "totp.reset";
}

/**
 * Le righe del supporto (`support.session_*`) e l'azzeramento del TOTP (`totp.reset`) non hanno
 * `userId`: l'operatore non e' un utente del cliente e il suo `User` non deve finire
 * nell'esportazione. Il nome sta in `after.operatorName`.
 */
function operatorNameOf(row: AuditRow): string | null {
  if (row.userId !== null || !isOperatorAction(row.action)) return null;
  const after = row.after;
  if (after === null || typeof after !== "object" || Array.isArray(after)) return null;
  const name = (after as Record<string, unknown>).operatorName;
  return typeof name === "string" ? name : null;
}

function mapLog(row: AuditRow): AuditLogData {
  return {
    id: row.id,
    userId: row.userId,
    userName: row.userId !== null ? displayUserName(row.user?.name) : operatorNameOf(row),
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    before: row.before ?? null,
    after: row.after ?? null,
    channel: row.channel,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    createdAt: row.createdAt,
  };
}

/**
 * Ogni filtro è un elemento dell'`AND`, mai una chiave sciolta sul `where`.
 * Prisma mette già in AND le chiavi distinte di un `where`, quindi finché i
 * filtri non si sovrappongono il risultato è lo stesso; il punto è che sul
 * `where` piatto due filtri sulla stessa chiave si sovrascrivono a vicenda e
 * il secondo vince in silenzio — è così che in `money.repository` il filtro
 * per conto aveva cancellato l'`OR` della ricerca. Qui i candidati alla
 * collisione ci sono già (`OR` della ricerca ed `entityType`, che porta sia
 * l'uguaglianza richiesta sia l'esclusione di sicurezza `notIn`): la lista in
 * AND li tiene separati per costruzione.
 */
function buildWhere(
  query: AuditRepoQuery,
  excludedEntityTypes: string[],
): Prisma.AuditLogWhereInput {
  const filtri: Prisma.AuditLogWhereInput[] = [];

  if (query.entityId) filtri.push({ entityId: query.entityId });
  if (query.action) filtri.push({ action: query.action });
  if (query.userId) filtri.push({ userId: query.userId });
  // Un'entità può comparire sotto più nomi (vedi auditEntityTypeValues), quindi
  // `in` e non `equals`; l'esclusione di sicurezza resta comunque in AND.
  const tipiRichiesti = query.entityTypes ?? (query.entityType ? [query.entityType] : []);
  if (tipiRichiesti.length > 0 || excludedEntityTypes.length > 0) {
    filtri.push({
      entityType: {
        ...(tipiRichiesti.length > 0 ? { in: tipiRichiesti } : {}),
        ...(excludedEntityTypes.length > 0 ? { notIn: excludedEntityTypes } : {}),
      },
    });
  }
  if (query.from || query.to) {
    filtri.push({
      createdAt: {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      },
    });
  }

  const search = query.search?.trim();
  if (search) {
    const alternative: Prisma.AuditLogWhereInput[] = [
      { entityId: { contains: search, mode: "insensitive" } },
      { action: { contains: search, mode: "insensitive" } },
      { entityType: { contains: search, mode: "insensitive" } },
      { user: { name: { contains: search, mode: "insensitive" } } },
    ];
    // Chiavi risolte dalle etichette italiane (vedi AuditRepoQuery).
    if (query.searchActions?.length) alternative.push({ action: { in: query.searchActions } });
    if (query.searchEntityTypes?.length) {
      alternative.push({ entityType: { in: query.searchEntityTypes } });
    }
    filtri.push({ OR: alternative });
  }

  return filtri.length > 0 ? { AND: filtri } : {};
}

export async function list(
  query: AuditRepoQuery,
  excludedEntityTypes: string[] = [],
): Promise<PaginatedAuditLogs> {
  const where = buildWhere(query, excludedEntityTypes);

  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: WITH_AUTHOR,
      // `id` come spareggio: due entry scritte nella stessa transazione
      // condividono il timestamp al microsecondo e senza un secondo criterio
      // potrebbero riapparire (o sparire) cambiando pagina.
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.auditLog.count({ where }),
  ]);
  return {
    items: rows.map(mapLog),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/**
 * Numeri di sintesi sugli stessi filtri dell'elenco. Le soglie temporali
 * arrivano già calcolate dal service: il confine di "oggi" dipende dal fuso
 * Europe/Rome, che non è affare del layer SQL.
 */
export async function stats(
  query: AuditRepoQuery,
  excludedEntityTypes: string[],
  since: { today: Date; week: Date },
): Promise<AuditStats> {
  const where = buildWhere(query, excludedEntityTypes);

  const [total, today, last7Days, actorRows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.count({ where: { AND: [where, { createdAt: { gte: since.today } }] } }),
    prisma.auditLog.count({ where: { AND: [where, { createdAt: { gte: since.week } }] } }),
    prisma.auditLog.groupBy({
      by: ["userId"],
      where: { AND: [where, { userId: { not: null } }] },
    }),
  ]);

  return { total, today, last7Days, actors: actorRows.length };
}
