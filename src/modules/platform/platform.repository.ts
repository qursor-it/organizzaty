import type { Prisma } from "@/generated/prisma/client";
import { platformDb, type PlatformDbClient } from "@/lib/db";
import { computeAccessState, type AccessState } from "@/modules/subscriptions/subscription.state";
import { findTotp } from "@/modules/totp/totp.repository";

/**
 * Metadati della piattaforma per il pannello `/piattaforma`: solo `Organization`, `Subscription`,
 * `Plan`, `PlatformSettings`, `Membership`, `User`, `PlatformAdmin`, `UserTotp`,
 * `PlatformAuditLog` e `PendingRegistration` (solo il conteggio, mai email o token; tabelle di sola piattaforma o senza azienda in contesto), mai i dati di un'azienda. Un test legge il testo del file e lo verifica.
 * Si raggiunge solo da `asPlatform` (src/lib/platform/as-platform.ts).
 */

export interface PlatformAdminState {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  deletedAt: Date | null;
  passwordChangedAt: Date | null;
  /** Conferma del TOTP, se esiste una riga confermata. */
  totpConfirmedAt: Date | null;
}

async function findAdminState(userId: string): Promise<PlatformAdminState | null> {
  const admin = await platformDb.platformAdmin.findUnique({
    where: { userId },
    select: {
      user: { select: { id: true, email: true, name: true, isActive: true, deletedAt: true, passwordChangedAt: true } },
    },
  });
  if (!admin) return null;
  const totp = await findTotp(userId);
  return { ...admin.user, totpConfirmedAt: totp?.confirmedAt ?? null };
}

/** Righe per pagina dell'elenco delle aziende. */
export const ORGANIZATIONS_PAGE_SIZE = 25;
/** Righe per pagina del registro. */
export const AUDIT_PAGE_SIZE = 50;
/** Ultime righe del registro nella scheda di un'azienda. */
export const DETAIL_AUDIT_ROWS = 20;

export type OrganizationOrder = "created" | "lastLogin";

/** Come e' nata un'azienda: dal pannello (o seed, o Qursor) oppure da una registrazione aperta. */
export type SignupSource = "platform" | "self_registration";

export interface OrganizationQuery {
  search?: string;
  state?: AccessState;
  planKey?: string;
  signupSource?: SignupSource;
  order?: OrganizationOrder;
  page: number;
}

/** Metadati di un'azienda: nessun dato d'azienda (clienti, fatture, task). */
export interface OrganizationMeta {
  id: string;
  name: string;
  createdAt: Date;
  state: AccessState;
  planKey: string;
  planName: string;
  trialEndsAt: Date | null;
  signupSource: SignupSource;
  ownerName: string | null;
  ownerEmail: string | null;
  lastLoginAt: Date | null;
}

export interface SubscriptionMeta {
  status: string;
  source: string;
  currentPeriodEndsAt: Date | null;
  lockedSince: Date | null;
  storageLimitBytesOverride: number | null;
  userLimitOverride: number | null;
  modulesOverride: string[];
  /** Interruttore dell'accesso del supporto, deciso dalla piattaforma. */
  supportAccessEnabled: boolean;
  note: string | null;
}

export interface PlatformAuditRow {
  id: string;
  createdAt: Date;
  actorEmail: string | null;
  action: string;
  organizationId: string | null;
  entityType: string;
  entityId: string;
  reason: string | null;
}

/** Colonne del registro che il pannello mostra: `before` e `after` restano fuori. */
const AUDIT_SELECT = {
  id: true,
  createdAt: true,
  actorEmail: true,
  action: true,
  organizationId: true,
  entityType: true,
  entityId: true,
  reason: true,
} satisfies Prisma.PlatformAuditLogSelect;

/** Rende letterali `%`, `_` e `\` nel testo cercato (in `LIKE` sono jolly). */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Lo stato si calcola dalle date: qui lo si traduce in un filtro sulla riga `Subscription`. */
function stateFilter(state: AccessState, now: Date): Prisma.SubscriptionWhereInput {
  switch (state) {
    case "suspended":
    case "deleting":
      return { status: state };
    case "trial":
      return { status: "trial", trialEndsAt: { gt: now } };
    case "active":
      return { status: "active", OR: [{ currentPeriodEndsAt: null }, { currentPeriodEndsAt: { gt: now } }] };
    case "locked":
      return {
        OR: [
          { status: "trial", OR: [{ trialEndsAt: null }, { trialEndsAt: { lte: now } }] },
          { status: "active", currentPeriodEndsAt: { lte: now } },
        ],
      };
  }
}

function organizationWhere(query: OrganizationQuery, now: Date): Prisma.OrganizationWhereInput {
  const and: Prisma.OrganizationWhereInput[] = [{ deletedAt: null }];
  const search = query.search?.trim();
  if (search) {
    const like = escapeLike(search);
    and.push({
      OR: [
        { name: { contains: like, mode: "insensitive" } },
        { memberships: { some: { role: "owner", user: { email: { contains: like, mode: "insensitive" } } } } },
      ],
    });
  }
  if (query.signupSource) and.push({ signupSource: query.signupSource });
  const sub: Prisma.SubscriptionWhereInput[] = [];
  if (query.state) sub.push(stateFilter(query.state, now));
  if (query.planKey) sub.push({ plan: { key: query.planKey } });
  if (sub.length > 0) and.push({ subscription: { is: { AND: sub } } });
  return { AND: and };
}

/** Ultimo accesso piu' recente fra le persone di ciascuna azienda. */
async function lastLoginByOrganization(ids: string[]): Promise<Map<string, Date>> {
  if (ids.length === 0) return new Map();
  const rows = await platformDb.$queryRaw<{ organizationId: string; lastLoginAt: Date }[]>`
    SELECT m."organizationId", max(u."lastLoginAt") AS "lastLoginAt"
    FROM "Membership" m JOIN "User" u ON u.id = m."userId"
    WHERE m."organizationId" = ANY(${ids}) AND u."lastLoginAt" IS NOT NULL
    GROUP BY m."organizationId"`;
  return new Map(rows.map((r) => [r.organizationId, r.lastLoginAt]));
}

const META_INCLUDE = {
  subscription: { include: { plan: { select: { key: true, name: true } } } },
  memberships: {
    where: { role: "owner" },
    orderBy: { createdAt: "asc" },
    take: 1,
    select: { user: { select: { name: true, email: true } } },
  },
} satisfies Prisma.OrganizationInclude;

type OrganizationWithMeta = Prisma.OrganizationGetPayload<{ include: typeof META_INCLUDE }>;

function toMeta(org: OrganizationWithMeta, lastLogin: Date | undefined, now: Date): OrganizationMeta {
  const sub = org.subscription;
  if (!sub) throw new Error(`Abbonamento mancante per l'azienda ${org.id}`);
  const owner = org.memberships[0]?.user ?? null;
  return {
    id: org.id,
    name: org.name,
    createdAt: org.createdAt,
    state: computeAccessState(sub, now).state,
    planKey: sub.plan.key,
    planName: sub.plan.name,
    trialEndsAt: sub.trialEndsAt,
    signupSource: org.signupSource === "self_registration" ? "self_registration" : "platform",
    ownerName: owner?.name ?? null,
    ownerEmail: owner?.email ?? null,
    lastLoginAt: lastLogin ?? null,
  };
}

async function listOrganizationMetas(
  query: OrganizationQuery,
  now: Date = new Date(),
): Promise<{ rows: OrganizationMeta[]; total: number }> {
  const where = organizationWhere(query, now);
  const skip = (Math.max(1, query.page) - 1) * ORGANIZATIONS_PAGE_SIZE;
  const total = await platformDb.organization.count({ where });

  let pageIds: string[];
  let lastLogins: Map<string, Date>;
  if (query.order === "lastLogin") {
    // Il massimo su una relazione non si ordina in Prisma: si ordinano in memoria i soli id,
    // poi si leggono i metadati delle sole righe di pagina.
    const all = await platformDb.organization.findMany({ where, select: { id: true, createdAt: true } });
    lastLogins = await lastLoginByOrganization(all.map((o) => o.id));
    all.sort((a, b) => {
      const la = lastLogins.get(a.id)?.getTime() ?? -1;
      const lb = lastLogins.get(b.id)?.getTime() ?? -1;
      return lb - la || b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1);
    });
    pageIds = all.slice(skip, skip + ORGANIZATIONS_PAGE_SIZE).map((o) => o.id);
  } else {
    const page = await platformDb.organization.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: ORGANIZATIONS_PAGE_SIZE,
      select: { id: true },
    });
    pageIds = page.map((o) => o.id);
    lastLogins = await lastLoginByOrganization(pageIds);
  }

  const orgs = await platformDb.organization.findMany({ where: { id: { in: pageIds } }, include: META_INCLUDE });
  const byId = new Map(orgs.map((o) => [o.id, o]));
  const rows = pageIds.flatMap((id) => {
    const org = byId.get(id);
    if (!org) return [];
    // Un'azienda senza abbonamento (creata a mano via SQL) non deve rendere inutilizzabile l'elenco.
    if (!org.subscription) {
      console.error(`[piattaforma] azienda senza abbonamento, saltata nell'elenco: ${org.id}`);
      return [];
    }
    return [toMeta(org, lastLogins.get(id), now)];
  });
  return { rows, total };
}

async function findOrganizationMeta(
  id: string,
  now: Date = new Date(),
): Promise<{ meta: OrganizationMeta; subscription: SubscriptionMeta } | null> {
  const org = await platformDb.organization.findFirst({ where: { id, deletedAt: null }, include: META_INCLUDE });
  if (!org?.subscription) return null;
  const lastLogins = await lastLoginByOrganization([id]);
  const sub = org.subscription;
  return {
    meta: toMeta(org, lastLogins.get(id), now),
    subscription: {
      status: sub.status,
      source: sub.source,
      currentPeriodEndsAt: sub.currentPeriodEndsAt,
      lockedSince: computeAccessState(sub, now).lockedSince,
      storageLimitBytesOverride: sub.storageLimitBytesOverride === null ? null : Number(sub.storageLimitBytesOverride),
      userLimitOverride: sub.userLimitOverride,
      modulesOverride: sub.modulesOverride,
      supportAccessEnabled: sub.supportAccessEnabled,
      note: sub.note,
    },
  };
}

/** L'azienda esiste ma non ha un abbonamento: la scheda non si puo' costruire, la pagina lo dice. */
async function findOrganizationWithoutSubscription(id: string): Promise<{ id: string; name: string } | null> {
  return platformDb.organization.findFirst({
    where: { id, deletedAt: null, subscription: { is: null } },
    select: { id: true, name: true },
  });
}

/** Nomi e chiavi delle fasce, per il filtro dell'elenco. */
async function listPlanOptions(): Promise<{ key: string; name: string }[]> {
  return platformDb.plan.findMany({ orderBy: { sortOrder: "asc" }, select: { key: true, name: true } });
}

export interface PlanRow {
  id: string;
  key: string;
  name: string;
  storageLimitBytes: number | null;
  userLimit: number | null;
  allModules: boolean;
  modules: string[];
  priceCents: number | null;
  provisional: boolean;
  /** Aziende con questa fascia. */
  organizations: number;
}

export interface PlatformSettingsRow {
  trialDays: number;
  lockedDeleteDays: number;
  defaultPlanKey: string;
  deletionGraceDays: number;
  legalAcceptanceRetentionMonths: number;
  deletionRunEnabled: boolean;
  autoDeleteLocked: boolean;
  importEnabled: boolean;
}

/** Le fasce con tutti i valori modificabili e quante aziende le usano. */
async function listPlans(): Promise<PlanRow[]> {
  const plans = await platformDb.plan.findMany({ orderBy: { sortOrder: "asc" }, include: { _count: { select: { subscriptions: true } } } });
  return plans.map(({ _count, storageLimitBytes, ...p }) => ({
    id: p.id,
    key: p.key,
    name: p.name,
    storageLimitBytes: storageLimitBytes === null ? null : Number(storageLimitBytes),
    userLimit: p.userLimit,
    allModules: p.allModules,
    modules: p.modules,
    priceCents: p.priceCents,
    provisional: p.provisional,
    organizations: _count.subscriptions,
  }));
}

async function findPlatformSettingsRow(): Promise<PlatformSettingsRow | null> {
  const s = await platformDb.platformSettings.findUnique({ where: { id: "platform" } });
  return s && { trialDays: s.trialDays, lockedDeleteDays: s.lockedDeleteDays, defaultPlanKey: s.defaultPlanKey,
      deletionGraceDays: s.deletionGraceDays,
      legalAcceptanceRetentionMonths: s.legalAcceptanceRetentionMonths,
      deletionRunEnabled: s.deletionRunEnabled,
      autoDeleteLocked: s.autoDeleteLocked,
      importEnabled: s.importEnabled,
    };
}

export interface RegistrationActivity {
  /** Registrazioni in attesa di conferma (solo il numero, mai le email). */
  pending: number;
  /** Aziende nate da registrazione nelle ultime 24 ore: la stessa conta del tetto giornaliero. */
  recentOrganizations: number;
  /** Quando e' stata scritta l'ultima riga `registration.cap_reached`. */
  lastCapReachedAt: Date | null;
  /** Quando e' stata scritta l'ultima riga `registration.requests_cap_reached` (contatore globale delle richieste esaurito). */
  lastRequestsCapReachedAt: Date | null;
}

async function readRegistrationActivity(now: Date = new Date()): Promise<RegistrationActivity> {
  const [pending, recentOrganizations, lastCap, lastRequestsCap] = await Promise.all([
    platformDb.pendingRegistration.count(),
    platformDb.organization.count({
      where: { signupSource: "self_registration", createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
    }),
    platformDb.platformAuditLog.findFirst({
      where: { action: "registration.cap_reached" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { createdAt: true },
    }),
    platformDb.platformAuditLog.findFirst({
      where: { action: "registration.requests_cap_reached" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { createdAt: true },
    }),
  ]);
  return {
    pending,
    recentOrganizations,
    lastCapReachedAt: lastCap?.createdAt ?? null,
    lastRequestsCapReachedAt: lastRequestsCap?.createdAt ?? null,
  };
}

/** Ultime righe del registro di un'azienda (stabile: data e id). */
async function listAuditForOrganization(
  organizationId: string,
  take: number = DETAIL_AUDIT_ROWS,
): Promise<PlatformAuditRow[]> {
  return platformDb.platformAuditLog.findMany({
    where: { organizationId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    select: AUDIT_SELECT,
  });
}

async function listAuditPage(page: number): Promise<{ rows: PlatformAuditRow[]; total: number }> {
  const [rows, total] = await Promise.all([
    platformDb.platformAuditLog.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (Math.max(1, page) - 1) * AUDIT_PAGE_SIZE,
      take: AUDIT_PAGE_SIZE,
      select: AUDIT_SELECT,
    }),
    platformDb.platformAuditLog.count(),
  ]);
  return { rows, total };
}

export interface TotpMemberRow {
  userId: string;
  name: string;
  email: string;
  /** Quando l'utente ha confermato il TOTP. */
  since: Date;
  isPlatformAdmin: boolean;
}

export interface TotpResetTarget {
  id: string;
  name: string;
  email: string;
  isPlatformAdmin: boolean;
  hasConfirmedTotp: boolean;
}

/**
 * Membri attivi dell'azienda che hanno il TOTP confermato: solo nome, email e data, mai il segreto.
 * Usa `platformDb`: sono tabelle di sola piattaforma e il pannello non ha un'azienda in contesto.
 */
async function listTotpMembers(organizationId: string): Promise<TotpMemberRow[]> {
  const rows = await platformDb.membership.findMany({
    where: {
      organizationId,
      user: { isActive: true, deletedAt: null, isServiceAccount: false, totp: { is: { confirmedAt: { not: null } } } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          platformAdmin: { select: { userId: true } },
          totp: { select: { confirmedAt: true } },
        },
      },
    },
  });
  return rows.flatMap((r) =>
    r.user.totp?.confirmedAt
      ? [{ userId: r.user.id, name: r.user.name, email: r.user.email, since: r.user.totp.confirmedAt, isPlatformAdmin: r.user.platformAdmin !== null }]
      : [],
  );
}

/**
 * L'utente che si vuole azzerare, riletto dentro la transazione: deve essere membro attivo di QUELL'azienda
 * (un id preso da un'altra scheda non trova niente). `client` e' la transazione dell'azzeramento.
 * Usa `platformDb`: sono tabelle di sola piattaforma e il pannello non ha un'azienda in contesto.
 */
async function findTotpResetTarget(
  organizationId: string,
  userId: string,
  client: PlatformDbClient = platformDb,
): Promise<TotpResetTarget | null> {
  const m = await client.membership.findFirst({
    where: { organizationId, userId, user: { isActive: true, deletedAt: null, isServiceAccount: false } },
    select: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          platformAdmin: { select: { userId: true } },
          totp: { select: { confirmedAt: true } },
        },
      },
    },
  });
  if (!m) return null;
  return {
    id: m.user.id,
    name: m.user.name,
    email: m.user.email,
    isPlatformAdmin: m.user.platformAdmin !== null,
    hasConfirmedTotp: m.user.totp?.confirmedAt != null,
  };
}

/**
 * Transazione su `platformDb` per le azioni del pannello: la modifica e la sua riga di registro
 * stanno insieme o non sta nessuna. Le funzioni passate usano solo i modelli di metadati.
 */
async function inTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  return platformDb.$transaction(fn);
}

export const platformRepository = {
  inTransaction,
  findAdminState,
  listOrganizationMetas,
  findOrganizationMeta,
  findOrganizationWithoutSubscription,
  listPlanOptions,
  listPlans,
  findPlatformSettingsRow,
  readRegistrationActivity,
  listAuditForOrganization,
  listAuditPage,
  listTotpMembers,
  findTotpResetTarget,
};

export type PlatformRepository = typeof platformRepository;
