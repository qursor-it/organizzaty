import { ModuleAccessLevel, Prisma, Role } from "@/generated/prisma/client";
import { prisma, batch, type DbClient } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";
import { findLoginIdentityByEmail } from "@/lib/platform/login-identity";
import { ValidationError } from "@/lib/errors";
import { currentOrganizationId } from "@/lib/organization-context";
import type { ReservedSequence } from "@/modules/invoices/invoice.numbering";
import type {
  UpdateProfileInput,
  UserListItem,
  UserModuleAccessMap,
  UserNotificationProfile,
  UserProfileData,
} from "./user.types";

/** Chiave della membership di un utente nell'azienda corrente. */
const membershipKey = async (userId: string) => ({
  organizationId_userId: { organizationId: await currentOrganizationId(), userId },
});

/** Funzione, non costante: in A2 l'azienda corrente cambia a ogni richiesta. */
async function listSelect() {
  return {
    id: true,
    name: true,
    email: true,
    isActive: true,
    createdAt: true,
    profile: { select: { discordUserId: true, googleCalendarEmail: true } },
    memberships: { where: { organizationId: await currentOrganizationId() }, select: { role: true } },
  } satisfies Prisma.UserSelect;
}

/** Solo chi ha una membership nell'azienda corrente è un utente dell'azienda. */
const inOrganization = async () => ({ memberships: { some: { organizationId: await currentOrganizationId() } } });

function mapListItem(row: {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  createdAt: Date;
  profile: { discordUserId: string | null; googleCalendarEmail: string | null } | null;
  memberships: { role: Role }[];
}): UserListItem {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.memberships[0].role,
    isActive: row.isActive,
    createdAt: row.createdAt,
    discordUserId: row.profile?.discordUserId ?? null,
    googleCalendarEmail: row.profile?.googleCalendarEmail ?? null,
  };
}

/**
 * Utente con i campi sensibili, per il login.
 * Passa da `platformDb` (src/lib/platform/login-identity.ts): senza azienda, col client
 * app, le membership annidate tornerebbero vuote.
 */
export const findByEmailWithSecret = findLoginIdentityByEmail;

/** Utente per email, senza campi sensibili (usato per risolvere il service account). */
export async function findByEmail(email: string): Promise<UserListItem | null> {
  const row = await prisma.user.findFirst({
    where: { email: normalizeEmail(email), deletedAt: null, ...(await inOrganization()) },
    select: await listSelect(),
  });
  return row ? mapListItem(row) : null;
}

export async function findById(id: string): Promise<UserListItem | null> {
  const row = await prisma.user.findFirst({
    where: { id, deletedAt: null, ...(await inOrganization()) },
    select: await listSelect(),
  });
  return row ? mapListItem(row) : null;
}

export async function listUsers(): Promise<UserListItem[]> {
  const rows = await prisma.user.findMany({
    where: { deletedAt: null, ...(await inOrganization()) },
    select: await listSelect(),
    orderBy: { createdAt: "asc" },
  });
  return rows.map(mapListItem);
}

/**
 * Posti occupati nell'azienda corrente: utenti attivi, non eliminati, esclusi gli account
 * macchina (il connettore non e' una persona e non toglie un posto).
 */
export async function countActiveSeats(): Promise<number> {
  return prisma.user.count({
    where: { isActive: true, isServiceAccount: false, deletedAt: null, ...(await inOrganization()) },
  });
}

/**
 * Garantisce la membership di un utente nell'azienda corrente. Serve al service
 * account: la sua email è dell'azienda, ma se una membership fosse stata tolta
 * (o l'account rilevato avesse perso l'appartenenza) la creazione la rimette.
 */
export async function ensureMembership(userId: string, role: Role = Role.member): Promise<void> {
  await prisma.membership.upsert({
    where: await membershipKey(userId),
    create: { userId, role },
    update: {},
  });
}

export async function updateRole(
  id: string,
  role: Role,
  db: DbClient = prisma,
): Promise<UserListItem> {
  await db.membership.update({ where: await membershipKey(id), data: { role } });
  const row = await db.user.findUniqueOrThrow({ where: { id }, select: await listSelect() });
  return mapListItem(row);
}

export async function setActive(
  id: string,
  isActive: boolean,
  db: DbClient = prisma,
): Promise<UserListItem> {
  const row = await db.user.update({
    where: { id },
    data: { isActive },
    select: await listSelect(),
  });
  return mapListItem(row);
}

export async function updateUser(
  id: string,
  data: {
    name: string;
    email: string;
    role: Role;
    isActive: boolean;
    passwordHash?: string;
  },
  db: DbClient = prisma,
): Promise<UserListItem> {
  const row = await db.user.update({
    where: { id },
    data: {
      name: data.name,
      email: data.email,
      memberships: {
        update: { where: await membershipKey(id), data: { role: data.role } },
      },
      isActive: data.isActive,
      // Con la password cambia anche l'istante che chiude le sessioni gia' aperte (pannello compreso).
      ...(data.passwordHash ? { passwordHash: data.passwordHash, passwordChangedAt: new Date() } : {}),
    },
    select: await listSelect(),
  });
  return mapListItem(row);
}

/** Campi del profilo che dipendono dall'azienda: stanno sulla membership. */
const MEMBERSHIP_PROFILE_SELECT = {
  vatNumber: true,
  taxCode: true,
  taxRegime: true,
  contributoPrevidenzialeRate: true,
  personalTaxRate: true,
  companyTaxRate: true,
  personalMainAccountId: true,
  personalTaxAccountId: true,
  companyMainAccountId: true,
  companyTaxAccountId: true,
  invoicePrefix: true,
  invoiceCurrentYear: true,
  invoiceNextSequence: true,
  defaultMoneyAccountId: true,
  email: true,
  phone: true,
  website: true,
  pec: true,
  sdi: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  postalCode: true,
  province: true,
  country: true,
  iban: true,
  bankName: true,
  logoUrl: true,
} satisfies Prisma.MembershipSelect;

const MEMBERSHIP_PROFILE_FIELDS = new Set(Object.keys(MEMBERSHIP_PROFILE_SELECT));

/** Divide una scrittura del profilo tra la persona e la membership. */
function splitProfile(data: Record<string, unknown>) {
  const person: Record<string, unknown> = {};
  const membership: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    (MEMBERSHIP_PROFILE_FIELDS.has(key) ? membership : person)[key] = value;
  }
  return {
    person: person as Prisma.UserProfileUpdateInput,
    membership: membership as Prisma.MembershipUpdateInput,
  };
}

type ProfileRow = Prisma.UserProfileGetPayload<true> &
  Prisma.MembershipGetPayload<{ select: typeof MEMBERSHIP_PROFILE_SELECT }>;

function mapProfile(row: ProfileRow): UserProfileData {
  return {
    ...row,
    contributoPrevidenzialeRate: row.contributoPrevidenzialeRate.toNumber(),
  };
}

/**
 * Riserva il prossimo numero della numerazione di una persona, con reset annuale.
 *
 * Atomico sotto concorrenza: il vecchio "leggi, poi scrivi" faceva leggere la
 * stessa sequenza a due richieste insieme (il secondo `create` della fattura
 * dava P2002). Qui:
 *  1. se l'anno è cambiato (o il contatore non ha anno) lo riporta a 1: una
 *     richiesta sola lo trova da fare, le altre aspettano la riga e, rivalutata
 *     la condizione, non trovano più niente;
 *  2. `increment` è un UPDATE ... SET x = x + 1: il database serializza le
 *     richieste e ognuna riceve il suo valore.
 * Va chiamata dentro la transazione della fattura: la riga resta bloccata fino
 * al commit, quindi un rollback restituisce il numero (niente buchi) e la
 * richiesta dopo prende quello successivo.
 */
export async function reserveInvoiceSequence(
  userId: string,
  year: number,
  db: DbClient = prisma,
): Promise<ReservedSequence> {
  const organizationId = await currentOrganizationId();
  await db.membership.updateMany({
    where: { organizationId, userId, OR: [{ invoiceCurrentYear: null }, { invoiceCurrentYear: { not: year } }] },
    data: { invoiceCurrentYear: year, invoiceNextSequence: 1 },
  });
  try {
    const row = await db.membership.update({
      where: await membershipKey(userId),
      data: { invoiceNextSequence: { increment: 1 } },
      select: { invoicePrefix: true, invoiceNextSequence: true },
    });
    // `increment` restituisce il valore dopo l'incremento: quello usato è il precedente.
    return { prefix: row.invoicePrefix, year, sequence: row.invoiceNextSequence - 1 };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      throw new ValidationError("L'emittente non fa parte di questa azienda");
    }
    throw error;
  }
}

/**
 * Solo per mostrare un nome: gli utenti con una membership nell'azienda del
 * contesto, attivi o no, senza controlli sull'attore. Chi non e' (piu') membro
 * non compare nella mappa, e chi chiama mostra "Ex membro".
 */
export async function resolveUserNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await prisma.user.findMany({
    where: { id: { in: unique }, ...(await inOrganization()) },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function listUserNames(): Promise<
  { id: string; name: string; googleCalendarEmail: string | null }[]
> {
  const rows = await prisma.user.findMany({
    where: { deletedAt: null, isActive: true, ...(await inOrganization()) },
    select: { id: true, name: true, profile: { select: { googleCalendarEmail: true } } },
    orderBy: { name: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    googleCalendarEmail: r.profile?.googleCalendarEmail ?? null,
  }));
}

/** Nome + ID Discord per una lista di utenti (usato dal modulo notifiche per i tag). */
export async function findNotificationProfiles(
  userIds: string[],
): Promise<UserNotificationProfile[]> {
  if (userIds.length === 0) return [];
  const rows = await prisma.user.findMany({
    where: { id: { in: userIds }, ...(await inOrganization()) },
    select: { id: true, name: true, profile: { select: { discordUserId: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    discordUserId: r.profile?.discordUserId ?? null,
  }));
}

/**
 * Sottoinsieme degli id dati che corrispondono a utenti realmente attivi e
 * non cancellati (usato dal modulo notifiche per filtrare i destinatari
 * prima di scrivere le righe in-app: chi è stato disattivato/rimosso non
 * deve ricevere nuove notifiche).
 */
export async function filterActiveIds(userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await prisma.user.findMany({
    where: { id: { in: userIds }, isActive: true, deletedAt: null, ...(await inOrganization()) },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * `db` serve a chi legge dentro una transazione (la fattura): con il client
 * globale la lettura prenderebbe una seconda connessione del pool mentre la
 * transazione ne tiene già una.
 */
export async function getProfile(
  userId: string,
  db: DbClient = prisma,
): Promise<UserProfileData | null> {
  const [person, membership] = await Promise.all([
    db.userProfile.findUnique({ where: { userId } }),
    db.membership.findUnique({ where: await membershipKey(userId), select: MEMBERSHIP_PROFILE_SELECT }),
  ]);
  return person && membership ? mapProfile({ ...person, ...membership }) : null;
}

export async function upsertProfile(
  userId: string,
  data: UpdateProfileInput,
): Promise<UserProfileData> {
  const { person, membership } = splitProfile(data);
  await batch([
    prisma.userProfile.upsert({
      where: { userId },
      update: person,
      create: { ...(person as Prisma.UserProfileUncheckedCreateInput), userId },
    }),
    prisma.membership.update({ where: await membershipKey(userId), data: membership }),
  ]);
  return (await getProfile(userId))!;
}

/** Firma caricata (o `null` su tutti e tre i campi per toglierla). */
export async function setSignature(
  userId: string,
  data: {
    signatureUrl: string | null;
    signatureStorageKey: string | null;
    signatureMimeType: string | null;
  },
): Promise<UserProfileData> {
  // Upsert: un utente può non avere ancora la riga di profilo. La firma è
  // della persona, quindi resta sul profilo.
  await prisma.userProfile.upsert({
    where: { userId },
    update: data,
    create: { userId, ...data },
  });
  return (await getProfile(userId))!;
}

/** Livelli di accesso per-modulo attualmente assegnati a un utente. */
export async function getModuleAccess(userId: string): Promise<UserModuleAccessMap> {
  const rows = await prisma.userModuleAccess.findMany({
    where: { membership: { organizationId: await currentOrganizationId(), userId } },
    select: { module: true, level: true },
    orderBy: { module: "asc" },
  });
  return rows as UserModuleAccessMap;
}

/** Livelli di accesso per-modulo per più utenti insieme, raggruppati per userId. */
export async function getModuleAccessForUsers(
  userIds: string[],
): Promise<Record<string, UserModuleAccessMap>> {
  if (userIds.length === 0) return {};
  const rows = await prisma.userModuleAccess.findMany({
    where: { membership: { organizationId: await currentOrganizationId(), userId: { in: userIds } } },
    select: { module: true, level: true, membership: { select: { userId: true } } },
    orderBy: { module: "asc" },
  });

  const byUser: Record<string, { module: string; level: ModuleAccessLevel }[]> = {};
  for (const row of rows) {
    (byUser[row.membership.userId] ??= []).push({ module: row.module, level: row.level });
  }
  return byUser as Record<string, UserModuleAccessMap>;
}

/**
 * Sostituisce i livelli di accesso per-modulo di un utente coi valori dati
 * (una entry per modulo effettivamente passato in `grants`), in transazione.
 */
export async function setModuleAccess(
  userId: string,
  grants: { module: string; level: ModuleAccessLevel }[],
  updatedById: string,
): Promise<void> {
  const { id: membershipId } = await prisma.membership.findUniqueOrThrow({
    where: await membershipKey(userId),
    select: { id: true },
  });
  await batch(
    grants.map((g) =>
      prisma.userModuleAccess.upsert({
        where: { membershipId_module: { membershipId, module: g.module } },
        update: { level: g.level, updatedById },
        create: { membershipId, module: g.module, level: g.level, updatedById },
      }),
    ),
  );
}
