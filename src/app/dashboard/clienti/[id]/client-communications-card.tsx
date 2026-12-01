import { MessageSquare } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/permissions";
import { canComment } from "@/modules/comments/comment.permissions";
import { listComments } from "@/modules/comments/comment.service";
import { listCommunications } from "@/modules/communications/communication.service";
import { CommentsSection } from "../../_components/comments-section";
import { CommunicationsSection } from "../../_components/communications-section";
import { CollapsibleSection } from "../../_components/collapsible-section";

export async function ClientCommunicationsCard({
  actor,
  clientId,
  path,
}: {
  actor: CurrentUser;
  clientId: string;
  path: string;
}) {
  // Come la pagina del lead: senza il modulo comunicazioni (sessione di supporto, membri senza accesso) niente chiamata.
  const canSeeCommunications = hasModuleAccess(actor, "communications", "read");
  const [comments, communications] = await Promise.all([
    listComments(actor, { entityType: "client", entityId: clientId }),
    canSeeCommunications ? listCommunications(actor, { clientId }) : Promise.resolve([]),
  ]);

  return (
    <div id="comunicazioni" className="scroll-mt-16">
      <CollapsibleSection
        title={
          <span className="flex items-center gap-2">
            <MessageSquare className="size-4 text-muted-foreground" />
            Comunicazioni
            {canSeeCommunications && (
              <span className="text-sm font-normal text-muted-foreground tabular-nums">
                · {communications.length}
              </span>
            )}
          </span>
        }
        defaultOpen
      >
        <div className="space-y-5">
          {canSeeCommunications && (
            <CommunicationsSection
              clientId={clientId}
              path={path}
              communications={communications}
              currentUserId={actor.id}
              canDeleteAny={hasModuleAccess(actor, "communications", "manage")}
            />
          )}

          <section className={canSeeCommunications ? "space-y-3 border-t pt-5" : "space-y-3"}>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Commenti interni <span className="tabular-nums">· {comments.length}</span>
            </h3>
            <CommentsSection
              entityType="client"
              entityId={clientId}
              path={path}
              comments={comments}
              currentUserId={actor.id}
              canDeleteAny={hasModuleAccess(actor, "comments", "manage")}
              canComment={canComment(actor)}
            />
          </section>
        </div>
      </CollapsibleSection>
    </div>
  );
}
