/**
 * Salvataggi della pagina non ancora arrivati al server: in attesa della pausa
 * di digitazione o già in volo. Li registra chi salva da sé (`useAutoSave`, il
 * titolo del canvas), per tutto il tempo in cui è montato.
 *
 * `flushPendingSaves` le salva tutte subito e ne aspetta la fine.
 */

/** Salva subito ciò che è in sospeso e si risolve quando il server ha risposto; se non c'è niente, non fa niente. */
export type PendingSaveFlush = () => Promise<unknown>;

const registry = new Set<PendingSaveFlush>();

/** Registra chi salva; restituisce la funzione che lo toglie. */
export function registerPendingSave(flush: PendingSaveFlush): () => void {
  registry.add(flush);
  return () => {
    registry.delete(flush);
  };
}

/** Salva tutto ciò che è in sospeso e aspetta le risposte. Un salvataggio fallito non ferma gli altri. */
export async function flushPendingSaves(): Promise<void> {
  await Promise.all([...registry].map((flush) => flush().catch(() => undefined)));
}
