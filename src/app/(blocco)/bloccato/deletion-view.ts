/** Cosa dice la pagina di blocco di un'azienda in `deleting` (C2, 6c). Funzione pura: la pagina legge, questa decide. */
export type DeletionView =
  | { kind: "running" }
  | { kind: "paused"; cancellable: boolean }
  | { kind: "scheduled"; scheduledFor: Date; cancellable: boolean };

export function deletionView(
  row: { startedAt: Date | null; scheduledFor: Date; origin?: string } | null,
  runEnabled: boolean,
): DeletionView {
  // Dopo il punto di non ritorno non si dice altro. Senza riga (stato incoerente) o con l'esecuzione spenta la data non vale:
  // gli avvisi tacciono e la data passerebbe senza effetto.
  if (row?.startedAt) return { kind: "running" };
  // Una cancellazione riapplicata dopo un ripristino (origin restore) non si annulla, e senza riga non c'e' niente da annullare:
  // il servizio rifiuterebbe, quindi il pulsante non compare.
  const cancellable = row !== null && row.origin !== "restore";
  if (!row || !runEnabled) return { kind: "paused", cancellable };
  return { kind: "scheduled", scheduledFor: row.scheduledFor, cancellable };
}
