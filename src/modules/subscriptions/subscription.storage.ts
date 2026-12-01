import { StorageLimitError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import { getEntitlements } from "./subscription.entitlements";

/** Per quanto una somma dello spazio si riusa prima di rileggere il database. */
export const STORAGE_USED_TTL_MS = 30_000;

const cache = new Map<string, { at: number; bytes: number }>();

/**
 * Spazio occupato da un'azienda: allegati non cancellati piu' PDF dei preventivi (`sumTotalBytes`).
 * E' una somma calcolata, non un contatore: gli archivi di export (`org/<id>/exports/`) non stanno
 * in nessuna delle due tabelle e quindi non contano. Tenuta 30 secondi in memoria.
 */
export async function getStorageUsedBytes(organizationId: string, now: number = Date.now()): Promise<number> {
  const hit = cache.get(organizationId);
  if (hit && now - hit.at < STORAGE_USED_TTL_MS) return hit.bytes;
  const bytes = await withOrganization(organizationId, () => attachmentRepo.sumTotalBytes());
  cache.set(organizationId, { at: now, bytes });
  return bytes;
}

/** Dimentica la somma di un'azienda: dopo un caricamento o una cancellazione. */
export function invalidateStorageUsed(organizationId: string): void {
  cache.delete(organizationId);
}

/**
 * Rifiuta un caricamento scelto dall'utente se porta oltre il limite dell'azienda (fascia o
 * override). `null` = nessun limite (Qursor, desktop). Va chiamata PRIMA di scrivere sullo storage.
 * Due caricamenti contemporanei possono superare il tetto di pochi MB: accettato.
 */
export async function assertStorageAvailable(
  organizationId: string,
  incomingBytes: number,
  audience: "member" | "external" = "member",
): Promise<void> {
  const { limits } = await getEntitlements(organizationId);
  if (limits.storageBytes === null) return;
  const used = await getStorageUsedBytes(organizationId);
  if (used + incomingBytes > limits.storageBytes) {
    throw new StorageLimitError(used, limits.storageBytes, incomingBytes, audience);
  }
}
