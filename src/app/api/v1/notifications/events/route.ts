import { userTopic } from "@/lib/collab/publish";
import { createSseRelayResponse, withSseAuth } from "@/lib/collab/sse-relay";

/**
 * Relay SSE della campanella notifiche: topic FISSO `userTopic(user.id)`
 * dell'utente autenticato — nessun query param, autorizzazione banale per
 * costruzione (non si può chiedere il topic di un altro utente).
 *
 * Near-copy di `src/app/api/v1/board/events/route.ts`: stesso baseline/
 * long-poll/backoff, in comune in `src/lib/collab/sse-relay.ts`. Il topic
 * viene bumpato lato app (`notifyUsers`, Fase 1) e lato sidecar (mention nei
 * campi collaborativi, Fase 4); qui lo si inoltra al browser, che fa refetch
 * del conteggio non letti (`notification-bell.tsx`).
 *
 * `force-dynamic`: uno stream SSE long-lived non va mai ottimizzato staticamente.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return withSseAuth((user) => createSseRelayResponse(userTopic(user.id)));
}
