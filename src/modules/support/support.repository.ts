import { prisma, type DbClient } from "@/lib/db";

/**
 * Accesso DB del consenso dal lato del cliente, tutto sul client d'azienda (`prisma`, con la RLS):
 * un'altra azienda non vede ne' tocca questi consensi. Di proposito NON esiste un metodo che cambi
 * `expiresAt` di una riga gia' creata: rinnovare vuol dire revocare e crearne una nuova.
 */

export interface GrantRow {
  id: string;
  grantedById: string;
  grantedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedById: string | null;
  lastEntryAt: Date | null;
}

const SELECT = {
  id: true,
  grantedById: true,
  grantedAt: true,
  expiresAt: true,
  revokedAt: true,
  revokedById: true,
  lastEntryAt: true,
} as const;

/** L'interruttore della piattaforma per l'azienda in contesto (`hub_app` legge la propria `Subscription`). */
export async function isSupportEnabled(db: DbClient = prisma): Promise<boolean> {
  const sub = await db.subscription.findFirst({ select: { supportAccessEnabled: true } });
  return sub?.supportAccessEnabled ?? false;
}

/** Il consenso vivo: non revocato e non scaduto. */
export function findActive(now: Date, db: DbClient = prisma): Promise<GrantRow | null> {
  return db.supportAccessGrant.findFirst({
    where: { revokedAt: null, expiresAt: { gt: now } },
    select: SELECT,
    orderBy: { grantedAt: "desc" },
  });
}

export function create(data: { grantedById: string; grantedAt: Date; expiresAt: Date }, db: DbClient = prisma): Promise<GrantRow> {
  return db.supportAccessGrant.create({ data, select: SELECT });
}

/**
 * Revoca i consensi vivi. Ritorna quanti ne ha toccati (0 = niente da revocare). Con `includeExpired`
 * tocca anche quelli scaduti e mai revocati: l'indice unico parziale (`revokedAt IS NULL`) li conta
 * ancora, quindi chi sta per crearne uno nuovo deve toglierli di mezzo.
 */
export async function revokeActive(
  revokedById: string,
  now: Date,
  db: DbClient = prisma,
  opts: { includeExpired?: boolean } = {},
): Promise<number> {
  const { count } = await db.supportAccessGrant.updateMany({
    where: opts.includeExpired ? { revokedAt: null } : { revokedAt: null, expiresAt: { gt: now } },
    data: { revokedAt: now, revokedById },
  });
  return count;
}

/** Nomi degli utenti per id (la tabella `User` e' globale e `hub_app` la legge). */
export async function namesByUserId(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export interface SupportEntryRow {
  id: string;
  createdAt: Date;
}

/** Gli ingressi del supporto: le righe `support.session_started` del registro dell'azienda (le scrive il task 15). */
export function listEntries(limit: number): Promise<SupportEntryRow[]> {
  return prisma.auditLog.findMany({
    where: { action: "support.session_started" },
    select: { id: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}
