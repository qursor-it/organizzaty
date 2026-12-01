import type { NextRequest } from "next/server";
import { withOrganization } from "@/lib/organization-context";
import { hasModuleAccess } from "@/lib/permissions";
import { boardTopic } from "@/lib/collab/publish";
import { createSseRelayResponse, withSseAuth } from "@/lib/collab/sse-relay";
import * as workspaceRepo from "@/modules/workspaces/workspace.repository";

/**
 * Relay SSE della sincronizzazione board (kanban) per un workspace.
 *
 * Architettura (mirror del relay di presenza): `BoardSyncProvider` (client) →
 * questo endpoint SSE (same-origin, `connect-src 'self'` già consentito) → poll
 * HTTP verso il sidecar (`GET /revisions?topic=workspace:<id>`, vedi
 * services/collab/hooks.ts) → store revisioni in-memory (services/collab/revisions.ts).
 * A ogni mutazione della board un service chiama `publishBoardChange` che bumpa
 * la revisione; qui la si inoltra al browser solo quando cambia, e il client fa
 * `router.refresh()`.
 *
 * Autorizzazione sul workspace, poi il baseline/long-poll/backoff generico è
 * in `src/lib/collab/sse-relay.ts` (condiviso con
 * `src/app/api/v1/notifications/events/route.ts`).
 *
 * `force-dynamic`: uno stream SSE long-lived non va mai ottimizzato staticamente.
 */
export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return withSseAuth(async (user) => {
    const workspaceId = request.nextUrl.searchParams.get("workspace");
    if (!workspaceId) {
      return new Response("workspace richiesto", { status: 400 });
    }

    // Autorizzazione: non esporre l'attività di un workspace privato altrui.
    const ws = await withOrganization(user.organizationId, () => workspaceRepo.findById(workspaceId));
    if (!ws) return new Response("not found", { status: 404 });
    if (
      ws.isPrivate &&
      ws.createdById !== user.id &&
      !hasModuleAccess(user, "workspaces", "manage")
    ) {
      return new Response("forbidden", { status: 403 });
    }

    return createSseRelayResponse(boardTopic(workspaceId));
  });
}
