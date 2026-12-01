import type { Prisma } from "@/generated/prisma/client";

/**
 * Regola di visibilita' delle email non abbinate, senza dipendenze dal client
 * dell'app: la usano il repository delle comunicazioni, il sidecar collab e la
 * presenza.
 */

/**
 * `toAddresses` è una lista separata da virgole (la sync scrive ", "): un
 * indirizzo si riconosce solo come voce intera. Un `contains` semplice
 * farebbe entrare nella casella di `info@x.it` anche la posta di
 * `marketing-info@x.it`.
 */
export function recipientIs(address: string): Prisma.CommunicationWhereInput[] {
  const a = address.toLowerCase();
  const mode = "insensitive" as const;
  return [
    { toAddresses: { equals: a, mode } },
    { toAddresses: { startsWith: `${a},`, mode } },
    { toAddresses: { endsWith: `,${a}`, mode } },
    { toAddresses: { endsWith: `, ${a}`, mode } },
    { toAddresses: { contains: `,${a},`, mode } },
    { toAddresses: { contains: `, ${a},`, mode } },
  ];
}

/** Mittente o destinatario fra gli `addresses` (confronto senza maiuscole). */
export function addressMatch(addresses: string[]): Prisma.CommunicationWhereInput {
  const lowerAddrs = addresses.map((a) => a.toLowerCase());
  return {
    OR: [
      ...lowerAddrs.map((a) => ({
        fromAddress: { equals: a, mode: "insensitive" as const },
      })),
      ...lowerAddrs.flatMap(recipientIs),
    ],
  };
}

/**
 * Regola di visibilita' delle comunicazioni lette per id o con la ricerca:
 * un'email NON abbinata a un cliente ne' a un lead la vede solo chi ha una
 * casella attiva con uno degli `addresses` fra mittente e destinatari (stessa
 * regola di `emailWhere`, nessun bypass per owner e admin). Le email abbinate
 * e i record che non sono email passano come sempre.
 */
export function visibilityWhere(
  addresses: string[],
): Prisma.CommunicationWhereInput {
  return {
    OR: [
      { kind: { not: "email" } },
      { clientId: { not: null } },
      { leadId: { not: null } },
      ...(addresses.length > 0 ? [addressMatch(addresses)] : []),
    ],
  };
}

/** Il minimo del client Prisma che serve a `isCommunicationHiddenFrom`. */
export interface VisibilityDb {
  emailAccount: {
    findMany: (args: {
      where: { userId: string; deletedAt: null };
      select: { emailAddress: true };
    }) => Promise<{ emailAddress: string }[]>;
  };
  communication: {
    findFirst: (args: {
      where: Prisma.CommunicationWhereInput;
      select: { id: true };
    }) => Promise<{ id: string } | null>;
  };
}

/**
 * True se la comunicazione e' un'email non abbinata che l'utente non puo'
 * vedere (nessuna sua casella attiva fra mittente e destinatari; l'account
 * macchina non ha caselle). Va chiamata dentro il contesto dell'azienda.
 */
export async function isCommunicationHiddenFrom(
  db: VisibilityDb,
  user: { id: string; isServiceAccount?: boolean },
  id: string,
): Promise<boolean> {
  const addresses = user.isServiceAccount
    ? []
    : (
        await db.emailAccount.findMany({
          where: { userId: user.id, deletedAt: null },
          select: { emailAddress: true },
        })
      ).map((a) => a.emailAddress);
  const row = await db.communication.findFirst({
    where: { id, AND: [visibilityWhere(addresses)] },
    select: { id: true },
  });
  return row === null;
}
