import type { Prisma, SubscriptionStatus } from "@/generated/prisma/client";
import { platformDb, type PlatformDbClient } from "@/lib/db";

/**
 * Accesso al database di piani e abbonamenti. Solo `platformDb`: `Plan`, `Subscription` e
 * `PlatformSettings` sono scritte dal ruolo di piattaforma (hub_app le legge soltanto), e
 * lo stato dell'azienda serve anche a chi non ha ancora un contesto d'azienda.
 */

const SUBSCRIPTION_WITH_PLAN = { plan: true } satisfies Prisma.SubscriptionInclude;
export type SubscriptionWithPlan = Prisma.SubscriptionGetPayload<{ include: typeof SUBSCRIPTION_WITH_PLAN }>;

export function findSubscriptionWithPlan(organizationId: string): Promise<SubscriptionWithPlan | null> {
  return platformDb.subscription.findUnique({ where: { organizationId }, include: SUBSCRIPTION_WITH_PLAN });
}

export function findPlatformSettings(client: PlatformDbClient = platformDb) {
  return client.platformSettings.findUnique({ where: { id: "platform" } });
}

export function updatePlatformSettings(data: Prisma.PlatformSettingsUpdateInput, client: PlatformDbClient = platformDb) {
  return client.platformSettings.update({ where: { id: "platform" }, data });
}

export function findPlan(id: string, client: PlatformDbClient = platformDb) {
  return client.plan.findUnique({ where: { id } });
}

/** Transazione per le scritture di fasce e impostazioni insieme alla loro riga di registro. */
export function inTransaction<T>(fn: (tx: PlatformDbClient) => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  return platformDb.$transaction(fn);
}

export function findPlanByKey(key: string, client: PlatformDbClient = platformDb) {
  return client.plan.findUnique({ where: { key } });
}

/** `client` = quello di una transazione aperta dal pannello (modifica e registro atomici). */
export function findSubscription(organizationId: string, client: PlatformDbClient = platformDb) {
  return client.subscription.findUnique({ where: { organizationId } });
}

export function insertSubscription(data: Prisma.SubscriptionUncheckedCreateInput, client: PlatformDbClient = platformDb) {
  return client.subscription.create({ data });
}

export function updatePlan(id: string, data: Prisma.PlanUpdateInput, client: PlatformDbClient = platformDb) {
  return client.plan.update({ where: { id }, data });
}

export function updateSubscription(
  organizationId: string,
  data: Prisma.SubscriptionUncheckedUpdateInput,
  client: PlatformDbClient = platformDb,
) {
  return client.subscription.update({ where: { organizationId }, data });
}

/** Tutte le aziende con abbonamento e fascia: il cron non ha un'azienda nel contesto. */
export function listSubscriptionsWithPlan(): Promise<SubscriptionWithPlan[]> {
  return platformDb.subscription.findMany({ include: SUBSCRIPTION_WITH_PLAN, orderBy: { createdAt: "asc" } });
}

/**
 * Prenota una soglia di avviso: vale solo se non e' gia' stata inviata (NULL o piu' alta).
 * Un'istruzione sola, quindi due tick insieme non mandano due avvisi. `true` = la soglia e' tua.
 */
export async function claimWarningThreshold(organizationId: string, days: number): Promise<boolean> {
  const { count } = await platformDb.subscription.updateMany({
    where: { organizationId, OR: [{ lastWarningDays: null }, { lastWarningDays: { gt: days } }] },
    data: { lastWarningDays: days },
  });
  return count === 1;
}

/** Rimette la soglia come era se l'invio dell'avviso e' fallito: il prossimo tick riprova. */
export async function releaseWarningThreshold(organizationId: string, days: number, previous: number | null): Promise<void> {
  await platformDb.subscription.updateMany({ where: { organizationId, lastWarningDays: days }, data: { lastWarningDays: previous } });
}

export type DeletionNoticeState = { days: number | null; warnedAt: Date | null };

/**
 * Prenota un avviso di cancellazione: confronta lo stato letto (soglia e ora) con quello nel database, in un'istruzione
 * sola, quindi due giri insieme non mandano due avvisi. Scrive la soglia con l'ora NULLA: l'ora si scrive con
 * `confirmDeletionNotice` solo dopo l'accodamento, cosi' un'interruzione non lascia un avviso "valido" mai partito.
 * `true` = e' tuo.
 */
export async function claimDeletionNotice(organizationId: string, days: number, previous: DeletionNoticeState): Promise<boolean> {
  const { count } = await platformDb.subscription.updateMany({
    where: { organizationId, lastDeletionWarningDays: previous.days, deletionWarnedAt: previous.warnedAt },
    data: { lastDeletionWarningDays: days, deletionWarnedAt: null },
  });
  return count === 1;
}

/** Scrive l'ora dell'avviso: solo dopo che almeno un'email e' stata accodata. */
export async function confirmDeletionNotice(organizationId: string, days: number, now: Date): Promise<boolean> {
  const { count } = await platformDb.subscription.updateMany({
    where: { organizationId, lastDeletionWarningDays: days, deletionWarnedAt: null },
    data: { deletionWarnedAt: now },
  });
  return count === 1;
}

/** Rimette lo stato com'era se l'avviso non e' partito: niente avviso, niente scrittura. */
export async function releaseDeletionNotice(organizationId: string, days: number, previous: DeletionNoticeState): Promise<void> {
  await platformDb.subscription.updateMany({
    where: { organizationId, lastDeletionWarningDays: days, deletionWarnedAt: null },
    data: { lastDeletionWarningDays: previous.days, deletionWarnedAt: previous.warnedAt },
  });
}

/** Le richieste di cancellazione in attesa: azienda e data fissata. */
export async function listScheduledDeletions(): Promise<{ organizationId: string; scheduledFor: Date; origin: string }[]> {
  return platformDb.organizationDeletion.findMany({ where: { state: "scheduled" }, select: { organizationId: true, scheduledFor: true, origin: true } });
}

/** Nomi delle aziende per id (anteprima del pannello). */
export async function listOrganizationNames(ids: string[]): Promise<Map<string, string>> {
  const rows = await platformDb.organization.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Le richieste da eseguire (programmate o in corso) con la data gia' passata, la piu' vecchia per prima. */
export async function listDueDeletions(now: Date): Promise<{ organizationId: string; origin: string; scheduledFor: Date; startedAt: Date | null }[]> {
  return platformDb.organizationDeletion.findMany({
    where: { state: { in: ["scheduled", "running"] }, scheduledFor: { lte: now } },
    select: { organizationId: true, origin: true, scheduledFor: true, startedAt: true },
    orderBy: [{ scheduledFor: "asc" }, { requestedAt: "asc" }, { id: "asc" }],
  });
}

/** Gli owner dell'azienda (destinatari degli avvisi): membership di piattaforma, nessun contesto d'azienda. */
export async function listOwnerUserIds(organizationId: string): Promise<string[]> {
  const rows = await platformDb.membership.findMany({ where: { organizationId, role: "owner" }, select: { userId: true } });
  return rows.map((r) => r.userId);
}

/** I membri non owner dell'azienda (destinatari degli avvisi di cancellazione). */
export async function listMemberUserIds(organizationId: string): Promise<string[]> {
  const rows = await platformDb.membership.findMany({
    where: { organizationId, role: { not: "owner" }, user: { isActive: true, deletedAt: null, isServiceAccount: false } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

export type StoredSubscriptionStatus = SubscriptionStatus;
