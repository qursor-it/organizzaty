import type { QuoteSnapshotAssets } from "./quote.types";

/**
 * Con quale prefisso si calcolano le chiavi di una versione di preventivo.
 *
 * Le versioni nate dopo la multi-azienda scrivono sotto `org/<azienda>/`; quelle
 * più vecchie hanno le loro copie sotto `quotes/<id>/versions/<n>/` senza
 * prefisso, e lo snapshot (immutabile) lo dice. Rigenerare il PDF di una
 * versione vecchia (`regenerateVersionPdf`) o annullarla deve ricadere sulle
 * stesse chiavi: altrimenti la copia di ripiego (`loadAssetBytes`) non
 * troverebbe i byte già scritti e resterebbero oggetti orfani.
 *
 * Scope `null` = chiavi senza prefisso. Una versione senza asset non ha chiavi
 * da confrontare: è nuova, vale l'azienda.
 */
export function keyScopeOfSnapshot(
  assets: QuoteSnapshotAssets | undefined,
  organizationId: string,
): string | null {
  const keys = [assets?.clientLogoKey, assets?.brandLogoKey, assets?.issuerSignatureKey].filter(
    (key): key is string => typeof key === "string" && key !== "",
  );
  if (keys.length === 0) return organizationId;
  return keys.every((key) => !key.startsWith("org/")) ? null : organizationId;
}
