/**
 * Pubblicazione di un segnale realtime "topic cambiato" verso il sidecar collab,
 * che ne incrementa la revisione (vedi services/collab/revisions.ts). Il relay
 * SSE dell'app (`/api/v1/board/events`) inoltra la revisione ai browser, che
 * fanno `router.refresh()` — così una mutazione fatta da un utente si riflette
 * su chi sta guardando la stessa vista.
 *
 * Best-effort: la sincronizzazione realtime è un arricchimento, non deve MAI far
 * fallire la mutazione. Se il sidecar è irraggiungibile o non configurato
 * (`COLLAB_INTERNAL_URL`/secret assenti) si degrada in silenzio (nessun update
 * live), esattamente come il relay di presenza.
 *
 * Riusa il canale interno protetto da `x-collab-secret` già usato dalla presence
 * (stesso `AUTH_SECRET`/`NEXTAUTH_SECRET`, nessun nuovo segreto).
 */


/** Timeout della POST /publish: un sidecar half-open non deve mai bloccare la mutation. */
const PUBLISH_TIMEOUT_MS = 2500;

/** Topic realtime di una board kanban (per-workspace: copre board team e personale). */
export function boardTopic(workspaceId: string): string {
  return `workspace:${workspaceId}`;
}

/** Incrementa la revisione di un topic sul sidecar (best-effort, non lancia). */
export async function publishTopic(topic: string): Promise<void> {
  const base = process.env.COLLAB_INTERNAL_URL;
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!base || !secret) return;
  try {
    await fetch(`${base}/publish`, {
      method: "POST",
      headers: {
        "x-collab-secret": secret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ topic }),
      cache: "no-store",
      // Un sidecar stallato/half-open (connessione accettata ma nessuna
      // risposta) non deve mai far attendere la mutation dell'utente: allo
      // scadere l'AbortSignal fa fallire la fetch, il catch sotto la ignora.
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
    });
  } catch {
    // Sidecar irraggiungibile/timeout: nessun update live, ma la mutazione è già persistita.
  }
}

/** Topic realtime personale di un utente (bump badge notifiche/campanella). */
export function userTopic(userId: string): string {
  return `user:${userId}`;
}

/** Notifica che la board di un workspace è cambiata (no-op se workspaceId nullo). */
export async function publishBoardChange(
  workspaceId: string | null | undefined,
): Promise<void> {
  if (!workspaceId) return;
  await publishTopic(boardTopic(workspaceId));
}
