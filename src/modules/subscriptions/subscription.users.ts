import { UserLimitError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import * as userRepo from "@/modules/users/user.repository";
import { getEntitlements } from "./subscription.entitlements";

/** Posti occupati: utenti attivi dell'azienda, senza eliminati ne' account macchina. */
export async function countActiveSeats(organizationId: string): Promise<number> {
  return withOrganization(organizationId, () => userRepo.countActiveSeats());
}

/**
 * Rifiuta un nuovo utente o la riattivazione di uno disattivato se i posti dell'azienda sono
 * pieni. `null` = nessun limite (Qursor, desktop). Scendere di fascia sotto il numero di utenti
 * attivi non ne toglie nessuno: qui si rifiuta solo l'aggiunta. Due creazioni contemporanee
 * all'ultimo posto possono superare il limite di uno: accettato, come per lo spazio.
 */
export async function assertUserSeatAvailable(organizationId: string): Promise<void> {
  const { limits } = await getEntitlements(organizationId);
  if (limits.users === null) return;
  const seats = await countActiveSeats(organizationId);
  if (seats >= limits.users) throw new UserLimitError(limits.users);
}
