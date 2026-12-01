import { platformDb } from "@/lib/db";

/**
 * Accesso DB della sessione di supporto (task 15), su `platformDb`: chi entra e' un amministratore
 * che non ha l'azienda del cliente in contesto, quindi `organizationId` e' sempre esplicito. Legge
 * il nome dell'azienda e dell'operatore, controlla se la fine di una sessione e' gia' scritta e,
 * all'ingresso, aggiorna `lastEntryAt` del consenso. Nient'altro: i dati del cliente non passano di qui.
 */

export async function findOrganizationName(organizationId: string): Promise<string | null> {
  const org = await platformDb.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  return org?.name ?? null;
}

export function findOperator(userId: string): Promise<{ id: string; name: string; email: string } | null> {
  return platformDb.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } });
}

/** La riga `support.session_ended` di questa sessione (`sid`) c'e' gia' nel registro del cliente? */
export async function hasSessionEnd(organizationId: string, grantId: string, sid: string): Promise<boolean> {
  const row = await platformDb.auditLog.findFirst({
    where: { organizationId, action: "support.session_ended", entityId: grantId, after: { path: ["sid"], equals: sid } },
    select: { id: true },
  });
  return row !== null;
}

export async function touchLastEntry(grantId: string, at: Date): Promise<void> {
  await platformDb.supportAccessGrant.update({ where: { id: grantId }, data: { lastEntryAt: at } });
}
