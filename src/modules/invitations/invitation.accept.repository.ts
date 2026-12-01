import { Prisma, type InvitationStatus, type ModuleAccessLevel, type Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";
import { findActiveMember, type ActiveMember } from "@/lib/auth/member";

/**
 * Accettazione dell'invito: solo `platformDb`. Chi accetta non ha una sessione ne' un'azienda in
 * contesto (e il suo `User` non esiste ancora), l'invito si trova dall'hash del token e l'azienda
 * e' quella della sua riga. Le righe d'azienda che nascono (`Membership`, `UserModuleAccess`)
 * portano `organizationId` esplicita: con questo ruolo il default `hub_current_organization_id()`
 * non c'e'. Il controllo sullo stato dell'azienda e sui posti sta nel service (la guardia di B3
 * e' sul client app, non qui).
 */

export interface InvitationForAccept {
  id: string;
  organizationId: string;
  organizationName: string;
  inviterName: string;
  name: string;
  email: string;
  role: Role;
  moduleAccess: { module: string; level: ModuleAccessLevel }[];
  status: InvitationStatus;
  expiresAt: Date;
  invitedById: string;
  /** Emesso dalla piattaforma (primo owner di un'azienda nuova): chi invita e' un amministratore, non un membro. */
  issuedByPlatform: boolean;
}

/** Nome mostrato al posto di chi ha emesso un invito della piattaforma. */
export const PLATFORM_INVITER_NAME = "Il team di Organizzaty";

export async function findByTokenHash(tokenHash: string): Promise<InvitationForAccept | null> {
  const row = await platformDb.invitation.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      organizationId: true,
      organization: { select: { name: true } },
      name: true,
      email: true,
      role: true,
      moduleAccess: true,
      status: true,
      expiresAt: true,
      invitedById: true,
      issuedByPlatform: true,
    },
  });
  if (!row) return null;
  const inviter = await platformDb.user.findUnique({ where: { id: row.invitedById }, select: { name: true } });
  const { organization, ...rest } = row;
  return {
    ...rest,
    organizationName: organization.name,
    inviterName: row.issuedByPlatform ? PLATFORM_INVITER_NAME : (inviter?.name ?? ""),
    moduleAccess: Array.isArray(row.moduleAccess) ? (row.moduleAccess as unknown as InvitationForAccept["moduleAccess"]) : [],
  };
}

/** Chi ha invitato, com'e' oggi nell'azienda dell'invito: attivo, con ruolo e permessi attuali. Null se non c'e' piu'. */
export async function findInviterMember(userId: string, organizationId: string): Promise<ActiveMember | null> {
  return findActiveMember(platformDb, userId, organizationId);
}

/** Chi ha emesso un invito della piattaforma e' ancora un amministratore, attivo e non eliminato? */
export async function isActivePlatformAdmin(userId: string): Promise<boolean> {
  const row = await platformDb.platformAdmin.findUnique({
    where: { userId },
    select: { user: { select: { isActive: true, deletedAt: true } } },
  });
  return row !== null && row.user.isActive && row.user.deletedAt === null;
}

/** Esiste un account con questa email (forma canonica, ricerca esatta) e qualunque sia il suo stato? */
async function emailTaken(tx: Pick<typeof platformDb, "user">, email: string): Promise<boolean> {
  const row = await tx.user.findFirst({ where: { email: normalizeEmail(email) }, select: { id: true } });
  return row !== null;
}

type Tx = Parameters<Parameters<typeof platformDb.$transaction>[0]>[0];

/**
 * Crea utente, profilo, membership e permessi dell'invito e lo lega all'utente. Il blocco comune
 * all'accettazione con password: la presa dell'invito e i controlli sull'email stanno
 * prima, nella stessa transazione. `passwordHash` nullo = account senza password.
 */
async function createMemberFromInvitation(
  tx: Tx,
  invitation: InvitationForAccept,
  input: { passwordHash: string | null; name: string; grants: { module: string; level: ModuleAccessLevel }[]; now: Date },
): Promise<string> {
  const user = await tx.user.create({
    data: {
      name: input.name,
      email: invitation.email,
      passwordHash: input.passwordHash,
      profile: { create: {} },
      memberships: {
        create: {
          organizationId: invitation.organizationId,
          role: invitation.role,
          invoiceCurrentYear: input.now.getFullYear(),
          moduleAccess: {
            create: input.grants.map((g) => ({
              organizationId: invitation.organizationId,
              module: g.module,
              level: g.level,
              updatedById: invitation.invitedById,
            })),
          },
        },
      },
    },
    select: { id: true },
  });
  await tx.invitation.update({ where: { id: invitation.id }, data: { acceptedUserId: user.id } });
  return user.id;
}

export type AcceptOutcome =
  | { kind: "accepted"; userId: string }
  | { kind: "used" | "revoked" | "expired" | "email_taken" };

/**
 * Prende l'invito e crea utente, profilo, membership e permessi, tutto o niente. Il
 * `updateMany` condizionato (`pending` e non scaduto) e' la presa: di due accettazioni insieme
 * la seconda aspetta la prima e poi trova l'invito gia' preso (conteggio 0). Un `P2002` (email
 * registrata da un'altra parte nello stesso istante) annulla la transazione, invito compreso,
 * che resta `pending`.
 */
export async function acceptInvitation(input: {
  invitation: InvitationForAccept;
  /** `null`: l'account nasce senza password. */
  passwordHash: string | null;
  name: string;
  grants: { module: string; level: ModuleAccessLevel }[];
  now: Date;
}): Promise<AcceptOutcome> {
  const { invitation, now } = input;
  try {
    // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
    return await platformDb.$transaction(async (tx): Promise<AcceptOutcome> => {
      if (await emailTaken(tx, invitation.email)) {
        // L'account puo' essere quello di una accettazione appena finita di questo stesso invito.
        const current = await tx.invitation.findUnique({ where: { id: invitation.id }, select: { status: true } });
        return { kind: current?.status === "accepted" ? "used" : "email_taken" };
      }

      const claimed = await tx.invitation.updateMany({
        where: { id: invitation.id, status: "pending", expiresAt: { gt: now } },
        data: { status: "accepted", acceptedAt: now },
      });
      if (claimed.count !== 1) {
        const current = await tx.invitation.findUnique({
          where: { id: invitation.id },
          select: { status: true },
        });
        if (current?.status === "revoked") return { kind: "revoked" };
        if (current?.status === "pending") return { kind: "expired" };
        return { kind: "used" };
      }

      const userId = await createMemberFromInvitation(tx, invitation, {
        passwordHash: input.passwordHash,
        name: input.name,
        grants: input.grants,
        now,
      });
      return { kind: "accepted", userId };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { kind: "email_taken" };
    }
    throw error;
  }
}
