import { platformDb } from "@/lib/db";

/**
 * Chi riceve le email di corredo (archivio pronto, avvisi di fine prova): nome e indirizzo di
 * utenti che l'azienda in contesto ha gia' scelto per le notifiche. Solo persone attive: un
 * utente disattivato, cancellato o un account macchina non riceve niente.
 */
export type MailRecipient = { id: string; name: string; email: string };

export async function findMailRecipients(userIds: string[]): Promise<MailRecipient[]> {
  if (userIds.length === 0) return [];
  return platformDb.user.findMany({
    where: { id: { in: userIds }, isActive: true, deletedAt: null, isServiceAccount: false },
    select: { id: true, name: true, email: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function findOrganizationName(organizationId: string): Promise<string | null> {
  const org = await platformDb.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  return org?.name ?? null;
}

/** Tutti gli owner attivi dell'azienda: ricevono gli avvisi di sicurezza (consenso del supporto). */
export async function findOwnerRecipients(organizationId: string): Promise<MailRecipient[]> {
  const rows = await platformDb.user.findMany({
    where: {
      isActive: true,
      deletedAt: null,
      isServiceAccount: false,
      memberships: { some: { organizationId, role: "owner" } },
    },
    select: { id: true, name: true, email: true },
    orderBy: { createdAt: "asc" },
  });
  return rows;
}

/** I membri attivi dell'azienda che non sono owner (con `findOwnerRecipients` sono tutte le persone dell'azienda). */
export async function findMemberRecipients(organizationId: string): Promise<MailRecipient[]> {
  return platformDb.user.findMany({
    where: {
      isActive: true,
      deletedAt: null,
      isServiceAccount: false,
      memberships: { some: { organizationId, role: { not: "owner" } } },
    },
    select: { id: true, name: true, email: true },
    orderBy: { createdAt: "asc" },
  });
}
